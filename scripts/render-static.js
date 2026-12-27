// Renders the site to static files with the server from `pnpm build`, and writes those that
// changed since the last run. It needs no build tools, so it also runs in production.
//
//   node scripts/render-static.js [folder]   writes to a folder, build-static unless given
//   node scripts/render-static.js --s3       publishes to the bucket named by PUBLISH_BUCKET_NAME

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, existsSync, rmSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { plan_publish } from './publish-plan.js';

// Editable's own routes that need a server.
const SERVER_ROUTES = new Set(['api', 'design-system', 'login', 'mcp', 'new', 'oauth']);
// The list names pages nothing links to, so the rest of its name is random and only found by listing.
const MANIFEST_PREFIX = '.published-';
const HTML = 'text/html; charset=utf-8';

const to_s3 = process.argv[2] === '--s3';
if (to_s3) {
	const { env } = process;
	if (env.PUBLISH_BUCKET_NAME === env.BUCKET_NAME)
		throw new Error('PUBLISH_BUCKET_NAME must not be the backup bucket, whose files are private.');
	// This process serves the published site and only knows its bucket, never the one for backups.
	delete env.EDITABLE_DEPLOYED;
	env.ORIGIN = env.PUBLISH_ORIGIN;
	env.BUCKET_NAME = env.PUBLISH_BUCKET_NAME;
	env.AWS_ENDPOINT_URL_S3 = env.PUBLISH_ENDPOINT_URL_S3 ?? '';
	env.AWS_REGION = env.PUBLISH_REGION ?? '';
	env.AWS_ACCESS_KEY_ID = env.PUBLISH_ACCESS_KEY_ID;
	env.AWS_SECRET_ACCESS_KEY = env.PUBLISH_SECRET_ACCESS_KEY;
}
delete process.env.DEMO_MODE;
process.env.RENDER_STATIC = '1';
// Otherwise visitors, which the renderer is one of, are sent to the live site.
delete process.env.PUBLISH_ORIGIN;

const origin = new URL(process.env.ORIGIN ?? '').origin;
const build = resolve('build');
if (!existsSync(build)) throw new Error('Run `pnpm build` first.');
const { server, app_path, mime_types } = await import(
	pathToFileURL(join(build, 'adapter-node.js')).href
);
await server.init({
	env: process.env,
	read: (file) => Readable.toWeb(createReadStream(join(build, 'server', file)))
});

const fetch_path = (path) =>
	server.respond(new Request(origin + path), { getClientAddress: () => '127.0.0.1' });

function folder_target(folder) {
	return {
		page_file: (path) => `${path || 'index'}.html`,
		find: async (prefix) =>
			(await readdir(folder).catch(() => [])).find((file) => file.startsWith(prefix)),
		read: (file) => readFile(join(folder, file), 'utf8'),
		async put(file, path) {
			const target = join(folder, file);
			await mkdir(dirname(target), { recursive: true });
			await copyFile(path, target);
		},
		remove: (file) => rm(join(folder, file), { force: true })
	};
}

async function s3_target() {
	const { delete_object, get_object, list_keys, put_file } =
		await import('../src/lib/server/s3.ts');
	return {
		// S3 serves an object at its exact name, so the page at /about is named "about".
		page_file: (path) => (path === '' ? 'index.html' : path === '404' ? '404.html' : path),
		find: async (prefix) => (await list_keys(prefix))[0],
		read: async (file) => String(await get_object(file)),
		put(file, path, type, immutable) {
			return put_file(file, path, {
				'Content-Type': type,
				// A CDN asks again for pages after a minute and for the rest after a day, so it drops what
				// is deleted without its cache being cleared.
				'Cache-Control': immutable
					? 'public, max-age=31536000, s-maxage=86400, immutable'
					: 'public, max-age=0, s-maxage=60, must-revalidate'
			});
		},
		remove: delete_object
	};
}

const target = to_s3
	? await s3_target()
	: folder_target(resolve(process.argv[2] ?? 'build-static'));

/** The files in place, as listed by the last publish (see publish-plan.js). */
const found_manifest = await target.find(MANIFEST_PREFIX);
const manifest_file = found_manifest ?? `${MANIFEST_PREFIX}${randomUUID()}.json`;
const previous = found_manifest ? JSON.parse(await target.read(found_manifest)) : {};
const current = {};

// Files named by their content are opened, with their type, only if they have to be written.
const immutable = new Map();
function publish_immutable(file, open) {
	current[file] = 'immutable';
	immutable.set(file, open);
}

// Other files wait on disk until everything has rendered, since a large site would fill the memory.
const staging = await mkdtemp(join(tmpdir(), 'editable-publish-'));
process.on('exit', () => rmSync(staging, { recursive: true, force: true }));
process.on('SIGTERM', () => process.exit(1));
let staged_count = 0;
async function stage(body) {
	const path = join(staging, String(staged_count++));
	await writeFile(path, body);
	return path;
}

const changed = new Map();
async function publish(file, body, type) {
	// The home page comes before a page at /index, and files in static/ before any page.
	if (Object.hasOwn(current, file)) return console.warn(`Skipped, ${file} is already taken.`);
	current[file] = createHash('sha256').update(body).digest('hex');
	if (current[file] !== previous.files?.[file])
		changed.set(file, { path: await stage(body), type });
}

// The scripts, styles, and files in static/.
const type_of = (response) => response.headers.get('content-type');
const client = join(build, 'client');
for (const entry of await readdir(client, { recursive: true, withFileTypes: true })) {
	if (!entry.isFile() || entry.name === '.DS_Store') continue;
	const path = join(entry.parentPath, entry.name);
	// Compressed copies are for the server; a CDN compresses by itself.
	if (/\.(br|gz)$/.test(path) && existsSync(path.slice(0, -3))) continue;
	const file = path.slice(client.length + 1);
	const type = mime_types[extname(file)] ?? 'application/octet-stream';
	if (file.startsWith(`${app_path}/immutable/`))
		publish_immutable(file, () => ({ body: createReadStream(path), type }));
	else await publish(file, await readFile(path), type);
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
		if (link_origin !== origin || pathname.startsWith(`/${app_path}/`)) continue;
		if (SERVER_ROUTES.has(pathname.split('/')[1])) continue;
		if (!Object.hasOwn(current, pathname.slice(1))) queue.add(pathname);
	}
}

/** Hosts serve 404.html at any depth, so unlike other pages it cannot load scripts relative to itself. */
const with_absolute_paths = (html) =>
	html
		.replaceAll(/"(?:\.\.?\/)+(?=_app\/)/g, '"/')
		.replace(/new URL\("[./]+", location\)\.pathname\.slice\(0, -1\)/, '""');

for (const path of queue) {
	let file;
	try {
		file = decodeURIComponent(path.slice(1));
	} catch {
		console.warn(`Malformed link: ${path}`);
		continue;
	}
	if (path.startsWith('/assets/')) {
		publish_immutable(file, async () => {
			const response = await fetch_path(path);
			return response.ok
				? { body: Readable.fromWeb(response.body), type: type_of(response) }
				: null;
		});
		continue;
	}
	const response = await fetch_path(path);
	const html_file = target.page_file(file);
	const publish_data = async () => {
		const data_path = `${path === '/' ? '' : path}/__data.json`;
		const data = await fetch_path(data_path);
		if (data.ok) await publish(data_path.slice(1), await data.text(), type_of(data));
	};
	const is_not_found_page = /(^|\/)404$/.test(path);

	if (response.status >= 300 && response.status < 400) {
		const { href } = new URL(response.headers.get('location'), origin + path);
		const location = href.replace(origin, '').replaceAll('&', '&amp;').replaceAll('"', '&quot;');
		await publish(html_file, `<meta http-equiv="refresh" content="0;url=${location}">`, HTML);
		await publish_data();
	} else if (!response.ok && !is_not_found_page) {
		// Content may hold broken links. Anything else must not replace a working site.
		if (response.status !== 404) throw new Error(`${path} failed with ${response.status}`);
		console.warn(`Not found, but linked: ${path}`);
	} else if (type_of(response)?.startsWith('text/html')) {
		const html = await response.text();
		await publish(html_file, is_not_found_page ? with_absolute_paths(html) : html, HTML);
		enqueue_links(html);
		if (is_not_found_page) continue;
		await publish_data();
	} else {
		await publish(file, Buffer.from(await response.arrayBuffer()), type_of(response));
	}
}

/** Do the work for every item, eight at a time. */
async function each(items, work) {
	const iterator = items[Symbol.iterator]();
	const worker = async () => {
		for (let next = iterator.next(); !next.done; next = iterator.next()) await work(next.value);
	};
	await Promise.all(Array.from({ length: 8 }, worker));
}

const plan = plan_publish(previous, current, {
	now: new Date(),
	grace_days: Number(process.env.ASSET_GRACE_PERIOD_DAYS || 7)
});
const save_manifest = async (manifest) =>
	target.put(manifest_file, await stage(JSON.stringify(manifest)), 'application/json', false);

if (!plan.is_unchanged) {
	// Listed before they are touched, so the next publish knows about them if this one is interrupted.
	await save_manifest(plan.started);

	// What pages use goes first, so the published site is never missing a file.
	const is_immutable = (file) => immutable.has(file);
	await each(plan.write.filter(is_immutable), async (file) => {
		const source = await immutable.get(file)();
		if (!source) {
			delete current[file];
			return console.warn(`Not found, but linked: /${file}`);
		}
		const path = await stage(source.body);
		await target.put(file, path, source.type, true);
		await rm(path);
	});
	await each(
		plan.write.filter((file) => !is_immutable(file)),
		(file) => target.put(file, changed.get(file).path, changed.get(file).type, false)
	);
	await each(plan.remove, (file) => target.remove(file));
	await save_manifest(plan.finished);
}
console.log(
	`Published ${Object.keys(current).length} files: ` +
		`${plan.write.length} written, ${plan.remove.length} removed.`
);
process.exit(0);
