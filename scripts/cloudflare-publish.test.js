// Publishes a new site with media to an R2 bucket, in Cloudflare's runtime on this machine and
// without an account. Run by `pnpm test:cloudflare`, which builds the Worker first.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, test } from 'node:test';

const folder = mkdtempSync(join(tmpdir(), 'editable-cloudflare-test-'));
const build = resolve('build-cloudflare');
let origin;
let wrangler;
let output = '';

/** The site's Worker, with URLs to publish without signing in and to look into the bucket. */
const test_worker = `
import site, { Assets, Site as BaseSite } from ${JSON.stringify(join(build, 'worker.js'))};
export { Assets };
export class Site extends BaseSite {
	async fetch(request) {
		const { pathname, searchParams } = new URL(request.url);
		if (pathname === '/_test/state') return Response.json(globalThis.site_publish_state);
		if (pathname === '/_test/stop') {
			globalThis.site_start_publishing();
			while (!this.publishing) await new Promise((resolve) => setTimeout(resolve, 1));
			globalThis.site_publish_state.stopped = true;
			while (globalThis.site_publish_state.running) await new Promise((resolve) => setTimeout(resolve, 1));
			return Response.json(globalThis.site_publish_state);
		}
		if (pathname === '/_test/cut-off') {
			globalThis.site_start_publishing();
			while (!this.publishing) await new Promise((resolve) => setTimeout(resolve, 1));
			await this.ctx.storage.put('publish_attempts', Number(searchParams.get('attempts')));
			await this.ctx.storage.sync();
			this.ctx.abort('Restarted by the test');
		}
		if (pathname !== '/_test/publish') return super.fetch(request);
		try {
			globalThis.site_start_publishing();
			const state = globalThis.site_publish_state;
			while (state.running) await new Promise((resolve) => setTimeout(resolve, 1));
			if (state.failed) throw new Error('Publishing failed');
			const { sql } = globalThis.site_storage;
			return Response.json(sql.exec("SELECT count(*) AS count FROM sqlite_master WHERE name = 'staged_chunks'").one());
		} catch (error) {
			return new Response(error.stack, { status: 500 });
		}
	}
}
export default {
	async fetch(request, env, ctx) {
		const [, area, key] = new URL(request.url).pathname.match(/^\\/_test\\/(bucket)\\/(.*)/) ?? [];
		if (!area) return site.fetch(request, env, ctx);
		if (!key) return Response.json((await env.PUBLISHED.list()).objects);
		const object = await env.PUBLISHED.get(decodeURIComponent(key));
		if (!object) return new Response(null, { status: 404 });
		return new Response(object.body, { headers: { 'content-type': object.httpMetadata.contentType } });
	}
};`;

async function free_port() {
	const server = createServer().listen(0, '127.0.0.1');
	await once(server, 'listening');
	const { port } = server.address();
	server.close();
	return port;
}

async function request(path, options) {
	const response = await fetch(origin + path, {
		...options,
		headers: { Authorization: 'Bearer test' }
	});
	assert.equal(response.status, 200, `${path}: ${await response.clone().text()}\n${output}`);
	return response;
}

async function publish() {
	const { count } = await (await request('/_test/publish')).json();
	assert.equal(count, 0, 'Files are left in the storage.');
}
const list_bucket = async () => (await request('/_test/bucket/')).json();

/** Restart the site during its nth attempt to publish; returns whether it went on, and how it ended. */
async function cut_off(attempts) {
	await fetch(`${origin}/_test/cut-off?attempts=${attempts}`).catch(() => {});
	const states = [];
	do {
		states.push(await (await request('/_test/state')).json());
		await new Promise((resolve) => setTimeout(resolve, 50));
	} while (states.at(-1).running);
	return { went_on: states[0].running, failed: states.at(-1).failed };
}

// A video with its poster, and an image with a smaller version.
const video = 'a'.repeat(64);
const image = 'b'.repeat(64);
const media = [
	{ id: `${video}.mp4`, path: `${video}.mp4`, type: 'video/mp4', size: 3_000_000 },
	{ id: `${video}.mp4/poster.webp`, path: `${video}/poster.webp`, type: 'image/webp', size: 5000 },
	{ id: `${image}.webp`, path: `${image}.webp`, type: 'image/webp', size: 9000 },
	{ id: `${image}.webp/w320.webp`, path: `${image}/w320.webp`, type: 'image/webp', size: 2000 }
].map((file, index) => ({ ...file, body: Buffer.alloc(file.size, `media ${index}`) }));

/** Upload the media, and link it from the home page. */
async function add_media() {
	for (const { id, body } of media) await request(`/_data/assets/${id}`, { method: 'PUT', body });

	const dump = await (await request('/_data/records')).text();
	const lines = dump.split('\n').map((line) => JSON.parse(line));
	const home_id = lines.find(({ row }) => row?.key === 'home_page_id').row.value;
	const { row } = lines.find(
		({ name, row }) => name === 'documents' && row.document_id === home_id
	);
	const data = JSON.parse(row.data);
	const links = Object.values(data.nodes).filter((node) => typeof node.href === 'string');
	assert.ok(links.length >= media.length);
	media.forEach(({ path }, index) => (links[index].href = `/assets/${path}`));
	row.data = JSON.stringify(data);
	const body = lines.map((line) => JSON.stringify(line)).join('\n');
	await request('/_data/records', { method: 'PUT', body });
}

before(async () => {
	const port = await free_port();
	origin = `http://localhost:${port}`;
	const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8').replace(/^\s*\/\/.*$/gm, ''));
	const worker = join(folder, 'worker.js');
	writeFileSync(worker, test_worker);
	writeFileSync(
		join(folder, 'wrangler.json'),
		JSON.stringify({
			...config,
			name: 'editable-test',
			main: worker,
			assets: { ...config.assets, directory: join(build, 'client') },
			r2_buckets: [{ binding: 'PUBLISHED', bucket_name: 'test' }],
			vars: {
				NODE_ENV: 'production',
				LANGUAGES: 'en',
				ORIGIN: origin,
				PUBLISH_ORIGIN: 'https://example.com',
				ADMIN_PASSWORD: 'test',
				DATA_TOKEN: 'test'
			}
		})
	);
	// In a process group of its own, so that stopping it stops everything it started.
	wrangler = spawn(
		'pnpm',
		['dlx', 'wrangler@4', 'dev', '--config', join(folder, 'wrangler.json'), '--port', String(port)],
		{ detached: true, stdio: ['ignore', 'pipe', 'pipe'] }
	);
	for (const stream of [wrangler.stdout, wrangler.stderr])
		stream.on('data', (chunk) => (output += chunk));
	for (let attempt = 0; ; attempt++) {
		if (await fetch(`${origin}/_test/bucket/`).catch(() => null)) break;
		assert.ok(attempt < 240 && wrangler.exitCode === null, `The Worker did not start.\n${output}`);
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	await add_media();
});

after(async () => {
	if (wrangler.exitCode === null) {
		process.kill(-wrangler.pid);
		await once(wrangler, 'close');
	}
	rmSync(folder, { recursive: true, force: true });
});

test('stops when asked to', async () => {
	const { failed } = await (await request('/_test/stop')).json();
	assert.equal(failed, false);
	assert.deepEqual(await list_bucket(), []);
});

test('gives up when every attempt is cut off, and publishes nothing', async () => {
	assert.ok((await cut_off(10)).failed);
	assert.deepEqual(await list_bucket(), []);
});

test('starts over after a restart', async () => {
	assert.deepEqual(await cut_off(2), { went_on: true, failed: false });
	assert.ok((await list_bucket()).some(({ key }) => key === 'index.html'));
});

test('publishes pages, scripts, and media', async () => {
	await publish();
	const keys = (await list_bucket()).map(({ key }) => key);
	for (const key of ['index.html', '404.html', 'blocks', 'index.md', '_app/version.json'])
		assert.ok(keys.includes(key), key);
	assert.ok(keys.some((key) => key.startsWith('_app/immutable/')));
	assert.match(
		await (await request('/_test/bucket/sitemap.xml')).text(),
		/https:\/\/example\.com\//
	);

	for (const { path, type, body } of media) {
		const file = await request(`/_test/bucket/assets/${path}`);
		assert.equal(file.headers.get('content-type'), type);
		assert.ok(body.equals(Buffer.from(await file.arrayBuffer())), path);
	}
});

test('writes nothing when nothing changed', async () => {
	const before = await list_bucket();
	await publish();
	assert.deepEqual(await list_bucket(), before);
});

test('renders only the page that was edited', async () => {
	const before = await list_bucket();
	const dump = await (await request('/_data/records')).text();
	const lines = dump.split('\n').map((line) => JSON.parse(line));
	const { row: slug } = lines.find(
		({ name, row }) => name === 'document_slugs' && row.slug === 'blocks' && row.is_active
	);
	for (const { name, row } of lines) {
		if (name !== 'documents' || row.type !== 'page') continue;
		// Every page would come out different, but only one counts as edited.
		const data = JSON.parse(row.data);
		data.nodes[row.document_id].title = { content: 'New title', marks: [], annotations: [] };
		row.data = JSON.stringify(data);
		if (row.document_id === slug.document_id) row.version = 'edited';
	}
	await request('/_data/records', {
		method: 'PUT',
		body: lines.map((line) => JSON.stringify(line)).join('\n')
	});
	await publish();
	const changed = (await list_bucket())
		.filter(({ key, uploaded }) => before.find((file) => file.key === key)?.uploaded !== uploaded)
		.map(({ key }) => key.replace(/^\.published-.*/, 'the list'));
	assert.deepEqual(changed.sort(), [
		'blocks',
		'blocks.md',
		'blocks/__data.json',
		'llms.txt',
		'the list'
	]);
});

test('removes the files of a deleted page', async () => {
	const dump = await (await request('/_data/records')).text();
	const lines = dump
		.split('\n')
		.filter((line) => !line.includes('"name":"document_slugs","row":{"slug":"blocks"'));
	await request('/_data/records', { method: 'PUT', body: lines.join('\n') });
	await publish();
	const { progress } = await (await request('/_test/state')).json();
	assert.equal(progress.phase, 'removing');
	assert.equal(progress.done, progress.total);
	const left = (await list_bucket()).filter(({ key }) => /^blocks\b/.test(key));
	assert.deepEqual(left, []);
});
