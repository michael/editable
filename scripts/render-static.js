// Renders the site to static files with the server from `pnpm build:renderer`, and writes those that
// changed since the last run to a folder. It needs no build tools, so it also runs in production.
//
// Usage: ORIGIN="https://example.com" node scripts/render-static.js [folder]

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, rmSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

// Editable's own routes that need a server.
const SERVER_ROUTES = new Set(['api', 'design-system', 'login', 'mcp', 'new', 'oauth']);

const out = resolve(process.argv[2] ?? 'build-static');
const manifest_file = join(out, '.published.json');
const renderer = resolve('build-renderer');
const origin = new URL(process.env.ORIGIN ?? '').origin;

const { server, app_path } = await import(pathToFileURL(join(renderer, 'adapter-node.js')).href);
await server.init({
	env: process.env,
	read: (file) => Readable.toWeb(createReadStream(join(renderer, 'server', file)))
});

const fetch_path = (path) =>
	server.respond(new Request(origin + path), { getClientAddress: () => '127.0.0.1' });

/** The hash of every file published last time, by its path. */
const previous = JSON.parse(await readFile(manifest_file, 'utf8').catch(() => '{}'));
const current = {};
const written = [];

async function write(file, body) {
	const target = join(out, file);
	await mkdir(dirname(target), { recursive: true });
	await pipeline(body, createWriteStream(target));
	written.push(file);
}

/** Files named by their content never change, so they are written once. */
async function publish_immutable(file, open) {
	current[file] = 'immutable';
	if (!previous[file]) await write(file, await open());
}

// Changed pages wait on disk until everything has rendered, since a large site would fill the memory.
const staging = await mkdtemp(join(tmpdir(), 'editable-publish-'));
process.on('exit', () => rmSync(staging, { recursive: true, force: true }));
const changed = [];

async function publish(file, body) {
	current[file] = createHash('sha256').update(body).digest('hex');
	if (current[file] === previous[file]) return;
	await writeFile(join(staging, String(changed.length)), body);
	changed.push(file);
}

// The scripts, styles, and files in static/.
const client = join(renderer, 'client');
for (const entry of await readdir(client, { recursive: true, withFileTypes: true })) {
	if (!entry.isFile() || entry.name === '.DS_Store') continue;
	const path = join(entry.parentPath, entry.name);
	const file = path.slice(client.length + 1);
	if (file.startsWith(`${app_path}/immutable/`))
		await publish_immutable(file, () => createReadStream(path));
	else await publish(file, await readFile(path));
}

// Every page, and what they link to.
const start = await (await fetch_path('/static-paths.json')).json();
const queue = new Set([...start, `/${app_path}/env.js`]);

function enqueue_links(html) {
	const values = [...html.matchAll(/\s(?:href|src|poster|content)="([^"]+)"/g)].map((m) => m[1]);
	const srcsets = [...html.matchAll(/\ssrcset="([^"]+)"/g)].flatMap((m) =>
		m[1].split(',').map((source) => source.trim().split(/\s/)[0])
	);
	for (const value of [...values, ...srcsets]) {
		if (!value.startsWith('/') && !value.startsWith(`${origin}/`)) continue;
		const { origin: link_origin, pathname } = new URL(value.replaceAll('&amp;', '&'), origin);
		const root = pathname.split('/')[1];
		if (link_origin !== origin || pathname.startsWith(`/${app_path}/`)) continue;
		if (SERVER_ROUTES.has(root)) continue;
		if (!current[pathname.slice(1)]) queue.add(pathname);
	}
}

for (const path of queue) {
	const file = decodeURIComponent(path.slice(1));
	if (path.startsWith('/assets/') && previous[file]) {
		current[file] = previous[file];
		continue;
	}
	const response = await fetch_path(path);
	const html_file = `${file || 'index'}.html`;
	const is_not_found_page = /(^|\/)404$/.test(path);

	if (response.status >= 300 && response.status < 400) {
		const { href } = new URL(response.headers.get('location'), origin + path);
		const target = href.replace(origin, '').replaceAll('&', '&amp;').replaceAll('"', '&quot;');
		await publish(html_file, `<meta http-equiv="refresh" content="0;url=${target}">`);
	} else if (!response.ok && !is_not_found_page) {
		// Content may hold broken links. Anything else must not replace a working site.
		if (response.status !== 404) throw new Error(`${path} failed with ${response.status}`);
		console.warn(`Not found, but linked: ${path}`);
	} else if (path.startsWith('/assets/')) {
		await publish_immutable(file, () => Readable.fromWeb(response.body));
	} else if (response.headers.get('content-type')?.startsWith('text/html')) {
		const html = await response.text();
		await publish(html_file, html);
		enqueue_links(html);
		if (is_not_found_page) continue;
		const data_path = `${path === '/' ? '' : path}/__data.json`;
		const data = await fetch_path(data_path);
		if (data.ok) await publish(data_path.slice(1), await data.text());
	} else {
		await publish(file, Buffer.from(await response.arrayBuffer()));
	}
}

// Everything pages use is in place by now, so the published site is never missing a file.
for (const [index, file] of changed.entries())
	await write(file, createReadStream(join(staging, String(index))));

// Scripts and media stay, since open tabs may still load them.
const removed = Object.keys(previous).filter((file) => !current[file]);
for (const file of removed)
	if (previous[file] === 'immutable') current[file] = 'immutable';
	else await rm(join(out, file), { force: true });

await writeFile(manifest_file, JSON.stringify(current));
const gone = removed.filter((file) => !current[file]);
console.log(
	`${Object.keys(current).length} files, ${written.length} written, ${gone.length} removed, ` +
		`${Math.round(process.resourceUsage().maxRSS / 1024)} MB`
);
for (const file of written.filter((file) => current[file] !== 'immutable'))
	console.log(`  ${file}`);
process.exit(0);
