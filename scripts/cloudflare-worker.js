// The entry of the Cloudflare build, copied next to the server by cloudflare-adapter.js. One
// Durable Object runs the whole site, like the one process elsewhere: its SQLite database holds
// the content and uploads, and requests see each other's writes at once.
/* global FixedLengthStream */
import { createHash, timingSafeEqual } from 'node:crypto';
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { app_path, client_files } from './client-files.js';
import { bucket_page_file, cache_control, publish_site } from './publish-site.js';
import { server } from './server.js';

/** Whether a request comes from `pnpm data:push` or `data:pull`, which set DATA_TOKEN while they run. */
function is_transfer(request, { DATA_TOKEN }) {
	if (!DATA_TOKEN || !new URL(request.url).pathname.startsWith('/_data/')) return false;
	const digest = (text) => createHash('sha256').update(text).digest();
	const authorization = request.headers.get('authorization') ?? '';
	return timingSafeEqual(digest(authorization), digest(`Bearer ${DATA_TOKEN}`));
}

/** Workers send a Content-Length, which Safari needs for video, and R2 takes streams, only of a fixed length. */
function with_fixed_length(response) {
	const length = response.headers.get('content-length');
	if (!length || !response.body) return response;
	const { readable, writable } = new FixedLengthStream(Number(length));
	// Fails when the visitor leaves early.
	response.body.pipeTo(writable).catch(() => {});
	return new Response(readable, response);
}

/** How often a publish that restarts cut off is started. Each attempt uploads only what is left. */
const PUBLISH_ATTEMPTS = 10;

/** Rows hold at most 8 MB. */
const CHUNK_BYTES = 1024 * 1024;

/**
 * Where publish-site.js writes to: an R2 bucket. Rendered files wait in the object's storage, since
 * a large site would fill the memory. Cloudflare's free plan allows 100,000 written rows a day, so
 * each takes one, and dropping the table at the end takes none.
 */
function bucket_target(bucket, sql) {
	// Starts higher for every publish, so what is left of a failed one cannot read the next one's files.
	let last_id = Date.now() * 1000;
	return {
		page_file: bucket_page_file,
		find: async (prefix) => (await bucket.list({ prefix })).objects[0]?.key,
		read: async (file) => (await bucket.get(file)).text(),
		async stage(body) {
			if (body instanceof ReadableStream) return body;
			const bytes =
				typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body);
			const ids = [];
			for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
				const chunk = bytes.subarray(start, start + CHUNK_BYTES);
				sql.exec('INSERT INTO staged_chunks (id, data) VALUES (?, ?)', ++last_id, chunk);
				ids.push(last_id);
			}
			return ids;
		},
		async put(file, staged, type, immutable) {
			const is_stream = staged instanceof ReadableStream;
			const read = (id) => sql.exec('SELECT data FROM staged_chunks WHERE id = ?', id).one().data;
			await bucket.put(file, is_stream ? staged : new Blob(staged.map(read)), {
				httpMetadata: { contentType: type, cacheControl: cache_control(immutable) }
			});
		},
		remove: (file) => bucket.delete(file)
	};
}

export class Site extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		// A restarted object may find the modules still loaded, so they look the storage up here.
		globalThis.site_storage = ctx.storage;
		globalThis.site_publish_state = { running: false, failed: false };
		globalThis.site_publish = env.PUBLISHED && ((origin) => this.publish(origin));
		// Requests wait until the site is migrated. The server starts once per loaded module, so an
		// object that restarted with an older state migrates here.
		ctx.blockConcurrencyWhile(async () => {
			await server.init({ env });
			await globalThis.site_migrate?.();
			// A restart cut a publish off. The alarm starts it again; until then it counts as running.
			if (await ctx.storage.get('publish_attempts')) {
				globalThis.site_publish_state.running = true;
				await ctx.storage.setAlarm(Date.now());
			}
		});
	}

	async fetch(request) {
		if (is_transfer(request, this.env) && globalThis.site_transfer) return this.transfer(request);
		return with_fixed_length(await this.respond(request));
	}

	respond(request, options) {
		return server.respond(request, {
			...options,
			getClientAddress: () => request.headers.get('cf-connecting-ip') ?? ''
		});
	}

	/** Publishes in alarms, since each may use as much CPU time and as many requests as a visit. */
	async publish(origin) {
		const { ASSETS, PUBLISHED, ASSET_GRACE_PERIOD_DAYS } = this.env;
		const open = async (file) => {
			const path = file.split('/').map(encodeURIComponent).join('/');
			const response = await ASSETS.fetch(new URL(path, origin));
			if (!response.ok) throw new Error(`${file} failed with ${response.status}`);
			const type = response.headers.get('content-type') ?? 'application/octet-stream';
			return { body: await response.arrayBuffer(), type };
		};
		const { sql } = this.ctx.storage;
		sql.exec('DROP TABLE IF EXISTS staged_chunks');
		sql.exec('CREATE TABLE staged_chunks (id INTEGER PRIMARY KEY, data BLOB NOT NULL)');
		const steps = publish_site({
			respond: async (request, options) => {
				// Lets waiting visitors in, since rendering keeps the object's one thread busy.
				await scheduler.wait(0);
				const response = await this.respond(request, options);
				// R2 takes no stream of unknown length, such as a video's poster.
				return response.body && !response.headers.has('content-length')
					? new Response(await response.arrayBuffer(), response)
					: with_fixed_length(response);
			},
			origin,
			app_path,
			client_files: client_files.map((file) => ({ file, open: () => open(file) })),
			target: bucket_target(PUBLISHED, sql),
			grace_days: Number(ASSET_GRACE_PERIOD_DAYS || 7),
			on_progress(progress) {
				const state = globalThis.site_publish_state;
				if (state.stopped) throw new Error('Stopped');
				state.progress = progress;
			}
		});
		const attempts = (await this.ctx.storage.get('publish_attempts')) ?? 0;
		await this.ctx.storage.put('publish_attempts', attempts + 1);
		const { promise, resolve, reject } = Promise.withResolvers();
		this.publishing = { steps, resolve, reject };
		await this.ctx.storage.setAlarm(Date.now());
		return promise;
	}

	async alarm() {
		if (!this.publishing) return this.publish_again();
		const { steps, resolve, reject } = this.publishing;
		try {
			if (!(await steps.next()).done) return void (await this.ctx.storage.setAlarm(Date.now()));
			resolve();
		} catch (error) {
			reject(error);
		}
		this.publishing = undefined;
		this.ctx.storage.sql.exec('DROP TABLE IF EXISTS staged_chunks');
		await this.ctx.storage.delete('publish_attempts');
	}

	/** Start a publish over that was lost in a restart, which repairs what it left in the bucket. */
	async publish_again() {
		const attempts = await this.ctx.storage.get('publish_attempts');
		if (!attempts) return;
		this.ctx.storage.sql.exec('DROP TABLE IF EXISTS staged_chunks');
		const state = globalThis.site_publish_state;
		state.running = false;
		if (attempts < PUBLISH_ATTEMPTS) return globalThis.site_start_publishing();
		console.error(`Publishing failed: the site restarted during each of ${attempts} attempts.`);
		state.failed = true;
		await this.ctx.storage.delete('publish_attempts');
	}

	async transfer(request) {
		if (request.url.endsWith('/_data/restart')) this.ctx.abort('Restarting');
		try {
			if (request.method === 'GET' || !request.url.endsWith('/_data/records'))
				return await globalThis.site_transfer(request);
			// Replacing the records keeps other requests out. An error thrown in there would reset the object.
			const body = await request.text();
			const replace = () =>
				globalThis.site_transfer(new Request(request.url, { method: 'PUT', body }));
			const result = await this.ctx.blockConcurrencyWhile(() =>
				replace().catch((error) => ({ error }))
			);
			if (result.error) throw result.error;
			return result;
		} catch (error) {
			console.error('Data transfer failed:', error);
			return new Response(error.cause?.message ?? error.message, { status: 500 });
		}
	}
}

const fetch_site = (request, env) => env.SITE.get(env.SITE.idFromName('site')).fetch(request);

/** Uploads, the only thing wrangler.jsonc lets Cloudflare cache. The cache ignores cookies, so pages stay out. */
export class Assets extends WorkerEntrypoint {
	async fetch(request) {
		const response = await fetch_site(request, this.env);
		if (response.status === 200) return response;
		// An upload that is missing now may arrive later.
		const uncached = new Response(response.body, response);
		uncached.headers.set('Cache-Control', 'no-store');
		return uncached;
	}
}

export default {
	fetch(request, env, ctx) {
		// The cache answers a range with the whole file, but Safari plays videos only in ranges.
		const cacheable =
			new URL(request.url).pathname.startsWith('/assets/') && !request.headers.has('range');
		return cacheable ? ctx.exports.Assets.fetch(request) : fetch_site(request, env);
	}
};
