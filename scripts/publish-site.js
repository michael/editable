// Renders the site to static files and writes those that changed since the last time. Used by
// scripts/render-static.js on a server and by scripts/cloudflare-worker.js inside the Worker.

import { createHash, randomUUID } from 'node:crypto';
import { plan_publish } from './publish-plan.js';

// Editable's own routes that need a server.
const SERVER_ROUTES = new Set(['api', 'design-system', 'login', 'mcp', 'new', 'oauth']);
// The list names pages nothing links to, so the rest of its name is random and only found by listing.
const MANIFEST_PREFIX = '.published-';
const HTML = 'text/html; charset=utf-8';

/** Buckets serve an object at its exact name, so the page at /about is named "about". */
export const bucket_page_file = (path) =>
	path === '' ? 'index.html' : path === '404' ? '404.html' : path;

/** A CDN asks again for pages after a minute and for the rest after a day, so it drops what is deleted by itself. */
export const cache_control = (immutable) =>
	immutable
		? 'public, max-age=31536000, s-maxage=86400, immutable'
		: 'public, max-age=0, s-maxage=60, must-revalidate';

/** Hosts serve 404.html at any depth, so unlike other pages it cannot load scripts relative to itself. */
const with_absolute_paths = (html) =>
	html
		.replaceAll(/"(?:\.\.?\/)+(?=_app\/)/g, '"/')
		.replace(/new URL\("[./]+", location\)\.pathname\.slice\(0, -1\)/, '""');

const type_of = (response) => response.headers.get('content-type');

/** Do the work for every item, eight at a time. */
export async function each(items, work) {
	const iterator = items[Symbol.iterator]();
	const worker = async () => {
		for (let next = iterator.next(); !next.done; next = iterator.next()) await work(next.value);
	};
	await Promise.all(Array.from({ length: 8 }, worker));
}

/**
 * Publishes in steps: it yields after every so many files, so a host that limits how much one run
 * may do can continue in the next.
 * @param {{
 *   respond: (request: Request, options: { platform: App.Platform }) => Promise<Response>,
 *   origin: string,
 *   app_path: string,
 *   client_files: Iterable<{ file: string, open: () => Promise<{ body: Uint8Array | ArrayBuffer, type: string }> }>,
 *   target: {
 *     page_file: (path: string) => string,
 *     find: (prefix: string) => Promise<string | undefined>,
 *     read: (file: string) => Promise<string>,
 *     stage: (body: any) => Promise<any>,
 *     put: (file: string, staged: any, type: string, immutable: boolean) => Promise<unknown>,
 *     remove: (files: string[]) => Promise<unknown>
 *   },
 *   grace_days: number,
 *   on_progress: (progress: { phase: 'building' | 'uploading' | 'removing', done: number, total: number }) => void,
 *   step?: number
 * }} options stage keeps a file until put writes it, once everything has rendered; on_progress is
 *   called before each page, after each upload, and before files are removed, and stops the publish
 *   by throwing
 */
export async function* publish_site({
	respond,
	origin,
	app_path,
	client_files,
	target,
	grace_days,
	on_progress,
	step = 200
}) {
	const fetch_path = (path) =>
		respond(new Request(origin + path), { platform: { static_origin: origin } });

	/** The files in place, as listed by the last publish (see publish-plan.js). */
	const found_manifest = await target.find(MANIFEST_PREFIX);
	const manifest_file = found_manifest ?? `${MANIFEST_PREFIX}${randomUUID()}.json`;
	const previous = found_manifest ? JSON.parse(await target.read(found_manifest)) : {};
	const current = {};

	// What this publish is made from, and the pages to render: every one, unless only some can differ.
	const plan_url = `/static-paths.json?published=${previous.id ?? ''}`;
	const { id, only_edited, paths } = await (await fetch_path(plan_url)).json();
	const is_in_place = (file) => only_edited && Object.hasOwn(previous.files, file);

	// Files named by their content are opened, with their type, only if they have to be written.
	const immutable = new Map();
	function publish_immutable(file, open) {
		current[file] = 'immutable';
		immutable.set(file, open);
	}

	const changed = new Map();
	async function publish(file, body, type) {
		// The home page comes before a page at /index, and files in static/ before any page.
		if (Object.hasOwn(current, file)) return console.warn(`Skipped, ${file} is already taken.`);
		current[file] = createHash('sha256').update(body).digest('hex');
		if (current[file] !== previous.files?.[file])
			changed.set(file, { staged: await target.stage(body), type });
	}

	// The scripts, styles, and files in static/, which only a new build changes.
	for (const { file, open } of only_edited ? [] : client_files) {
		if (file.endsWith('.DS_Store')) continue;
		if (file.startsWith(`${app_path}/immutable/`)) publish_immutable(file, open);
		else {
			const { body, type } = await open();
			await publish(file, new Uint8Array(body), type);
		}
	}

	// The pages, what lists them, and what they link to.
	const lists = ['/sitemap.xml', '/robots.txt', '/llms.txt'];
	const queue = new Set([...paths, ...lists, `/${app_path}/env.js`]);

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
			const file = pathname.slice(1);
			// A page's Markdown version is edited with it.
			if (!file.endsWith('.md') && (is_in_place(file) || is_in_place(target.page_file(file))))
				continue;
			if (!Object.hasOwn(current, file)) queue.add(pathname);
		}
	}

	let rendered = 0;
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
				return response.ok ? { body: response.body, type: type_of(response) } : null;
			});
			continue;
		}
		if (++rendered % step === 0) yield;
		// Only the pages count. What they link to, such as their Markdown versions, follows quickly.
		const done = Math.min(rendered, paths.length);
		on_progress({ phase: 'building', done, total: paths.length });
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
			await publish(file, new Uint8Array(await response.arrayBuffer()), type_of(response));
		}
	}

	// Everything else stays. Media that an edit removed is noticed when every page is rendered.
	if (only_edited)
		for (const [file, hash] of Object.entries(previous.files))
			if (!Object.hasOwn(current, file)) current[file] = hash;

	const plan = plan_publish(previous, current, { now: new Date(), grace_days });
	const save_manifest = async (manifest) =>
		target.put(
			manifest_file,
			await target.stage(JSON.stringify(manifest)),
			'application/json',
			false
		);

	if (!plan.is_unchanged || previous.id !== id) {
		// Listed before they are touched, so the next publish knows about them if this one is interrupted.
		await save_manifest(plan.started);

		let written = 0;
		const count_written = () =>
			on_progress({ phase: 'uploading', done: ++written, total: plan.write.length });
		async function write_immutable(file) {
			const source = await immutable.get(file)();
			if (!source) {
				delete current[file];
				return console.warn(`Not found, but linked: /${file}`);
			}
			await target.put(file, await target.stage(source.body), source.type, true);
			count_written();
		}
		async function write_changed(file) {
			const { staged, type } = changed.get(file);
			await target.put(file, staged, type, false);
			count_written();
		}
		const is_immutable = (file) => immutable.has(file);
		let removed = 0;
		async function remove(files) {
			removed += files.length;
			on_progress({ phase: 'removing', done: removed, total: plan.remove.length });
			await target.remove(files);
		}
		// What pages use goes first, so the published site is never missing a file.
		for (const [files, work] of [
			[plan.write.filter(is_immutable), (batch) => each(batch, write_immutable)],
			[plan.write.filter((file) => !is_immutable(file)), (batch) => each(batch, write_changed)],
			[plan.remove, remove]
		]) {
			for (let i = 0; i < files.length; i += step) {
				yield;
				const batch = files.slice(i, i + step);
				await work(batch);
				// What is done stays done, so a publish that is interrupted continues from here.
				for (const file of batch) {
					if (Object.hasOwn(current, file)) plan.started.files[file] = current[file];
					else delete plan.started.files[file];
				}
				if (i + step < files.length) await save_manifest(plan.started);
			}
		}
		// Only a finished publish has an id, so after any other, every page is rendered.
		await save_manifest({ id, ...plan.finished });
	}
	console.log(
		`Published ${Object.keys(current).length} files: ` +
			`${plan.write.length} written, ${plan.remove.length} removed.`
	);
}
