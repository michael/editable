// The entry of the Cloudflare build, copied next to the server by cloudflare-adapter.js. One
// Durable Object runs the whole site, like the one process elsewhere: its SQLite database holds
// the content and uploads, and requests see each other's writes at once.
/* global FixedLengthStream */
import { createHash, timingSafeEqual } from 'node:crypto';
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { server } from './server.js';

/** Whether a request comes from `pnpm data:push` or `data:pull`, which set DATA_TOKEN while they run. */
function is_transfer(request, { DATA_TOKEN }) {
	if (!DATA_TOKEN || !new URL(request.url).pathname.startsWith('/_data/')) return false;
	const digest = (text) => createHash('sha256').update(text).digest();
	const authorization = request.headers.get('authorization') ?? '';
	return timingSafeEqual(digest(authorization), digest(`Bearer ${DATA_TOKEN}`));
}

export class Site extends DurableObject {
	constructor(ctx, env) {
		super(ctx, env);
		// A restarted object may find the modules still loaded, so they look the storage up here.
		globalThis.site_storage = ctx.storage;
		// Requests wait until the site is migrated. The server starts once per loaded module, so an
		// object that restarted with an older state migrates here.
		ctx.blockConcurrencyWhile(async () => {
			await server.init({ env });
			await globalThis.site_migrate?.();
		});
	}

	async fetch(request) {
		if (is_transfer(request, this.env) && globalThis.site_transfer) return this.transfer(request);
		const response = await server.respond(request, {
			getClientAddress: () => request.headers.get('cf-connecting-ip') ?? ''
		});
		// Workers send a Content-Length only for streams of a fixed length; Safari needs it for video.
		const length = response.headers.get('content-length');
		if (!length || !response.body) return response;
		const { readable, writable } = new FixedLengthStream(Number(length));
		// Fails when the visitor leaves early.
		response.body.pipeTo(writable).catch(() => {});
		return new Response(readable, response);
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
