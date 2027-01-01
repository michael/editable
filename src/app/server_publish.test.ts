import { beforeEach, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
	LANGUAGES: 'en,de',
	ORIGIN: 'https://edit.example.com',
	PUBLISH_ORIGIN: 'https://example.com',
	PUBLISH_BUCKET_NAME: 'example-com',
	PUBLISH_ENDPOINT_URL_S3: '',
	PUBLISH_REGION: 'auto',
	PUBLISH_ACCESS_KEY_ID: 'id',
	PUBLISH_SECRET_ACCESS_KEY: 'secret'
}));
vi.mock('$app/env/private', () => env);
const build = vi.hoisted(() => ({ version: '1' }));
vi.mock('$app/env', async (import_original) => ({
	...(await import_original<object>()),
	get version() {
		return build.version;
	}
}));
vi.mock('$app/server', () => ({ getRequestEvent: () => ({ locals: {} }) }));
vi.mock('#app/server_publisher.js', async (import_original) => ({
	...(await import_original<object>()),
	write_static_site: async () => {}
}));
vi.mock('#app/services.js', async () => {
	const { DatabaseSync } = await import('node:sqlite');
	const { mkdtempSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { sqlite_backend } = await import('#lib/server/backends/sqlite_backend.js');
	const asset_dir = mkdtempSync(`${tmpdir()}/editable-assets-`);
	return { backend: sqlite_backend({ db: new DatabaseSync(':memory:'), asset_dir }) };
});

import { backend } from '#app/services.js';
import { apply_migrations } from './migrations.js';
import { get_site_content } from './page_browser_data.js';
import { delete_page_document, set_page_slug } from './server_pages.js';
import { publish_state } from '#app/server_publisher.js';
import {
	count_changes,
	get_published_path,
	list_changes,
	live_site_redirect,
	parse_publish_origin,
	plan_rendering,
	start_publishing
} from './server_publish.js';

await apply_migrations(backend as never);

const now = new Date().toISOString();
const save_page = (document_id: string, slug: string, type = 'page') =>
	backend.save_documents({
		documents: [
			{
				document_id,
				type,
				data: { document_id, nodes: { [document_id]: { id: document_id, type } } } as never,
				created_at: now,
				updated_at: now
			}
		],
		slugs: slug ? [{ slug, document_id, is_active: true, created_at: now }] : []
	});
const save_setting = (key: string, value: string) =>
	backend.save_documents({ settings: [{ key, value }] });

async function publish() {
	start_publishing();
	await vi.waitUntil(() => !publish_state().running);
}

beforeEach(async () => {
	for (const { document_id } of await backend.list_documents())
		await backend.delete_page(document_id);
	await save_page('home', '');
	await save_page('about', 'about');
	await save_page('contact', 'contact');
	await save_page('nav_1', '', 'nav');
	await save_setting('home_page_id', 'home');
	await save_setting('published_at', '');
});

it('lists new, changed, and deleted content since the last publish', async () => {
	expect(await list_changes()).toBeNull();
	expect(await count_changes()).toBeNull();

	await publish();
	expect(await list_changes()).toEqual([]);
	expect(await count_changes()).toBe(0);

	await save_page('home', '');
	await save_page('nav_1', '', 'nav');
	await save_page('news', 'news');
	await backend.delete_page('contact');
	const changes = await list_changes();
	expect(changes).toHaveLength(4);
	expect(await count_changes()).toBe(4);
	expect(changes).toEqual(
		expect.arrayContaining([
			{ title: 'Home', path: '/', type: 'edited' },
			{ title: 'Navigation', path: '', type: 'edited' },
			{ title: 'Untitled page', path: '/news', type: 'new' },
			{ title: 'Untitled page', path: '/contact', type: 'deleted' }
		])
	);
});

it('counts a new URL and an edited translation as changes of the page', async () => {
	await publish();
	await backend.save_documents({
		slugs: [{ slug: 'about-us', document_id: 'about', is_active: true, created_at: now }]
	});
	expect(await list_changes()).toEqual([
		{ title: 'Untitled page', path: '/about-us', type: 'edited' }
	]);
	expect(await count_changes()).toBe(1);

	await publish();
	await backend.save_translations({
		expect: { documents: {}, translations: [] },
		put: [{ document_id: 'about', language: 'de', value: '{}', updated_at: now }],
		delete: [],
		asset_refs: []
	});
	expect(await list_changes()).toEqual([
		{ title: 'Untitled page', path: '/about-us', type: 'edited' }
	]);
	expect(await count_changes()).toBe(1);
});

it('renders only edited pages when no other page can differ', async () => {
	const publish_id = async () => {
		await publish();
		return (await plan_rendering(null)).id;
	};
	const paths = async (id: string | null) => (await plan_rendering(id)).paths;

	let id = await publish_id();
	expect(await plan_rendering(id)).toEqual({ id, paths: null });
	await save_page('about', 'about');
	await save_page('home', '');
	expect((await paths(id))?.sort()).toEqual(['/', '/about']);
	expect((await plan_rendering(id)).id).not.toBe(id);

	// Another publish is in place, such as an unfinished one or one from another site.
	expect(await paths(null)).toBeNull();
	expect(await paths('other')).toBeNull();
	build.version = '2';
	expect(await paths(id)).toBeNull();
	build.version = '1';

	for (const change of [
		() => save_page('nav_1', '', 'nav'),
		() => save_page('news', 'news'),
		() => backend.delete_page('contact'),
		() =>
			backend.save_documents({
				slugs: [{ slug: 'about-us', document_id: 'about', is_active: true, created_at: now }]
			})
	]) {
		id = await publish_id();
		await save_page('home', '');
		expect(await paths(id)).toEqual(['/']);
		await change();
		expect(await paths(id)).toBeNull();
	}
});

it('counts a deployed update as a change until it is published', async () => {
	await publish();
	build.version = '2';
	expect(await count_changes()).toBe(1);
	expect(await list_changes()).toEqual([{ title: 'Website update', path: '', type: 'edited' }]);
	await publish();
	expect(await count_changes()).toBe(0);
	expect(await list_changes()).toEqual([]);
	build.version = '1';
});

it('sends visitors to the live site once it is published', async () => {
	const visit = (path: string) => live_site_redirect(new URL(path, 'https://edit.example.com'));
	expect(await visit('/about')).toBeNull();

	await save_setting('published_at', now);
	expect(await visit('/about?ref=mail')).toBe('https://example.com/about?ref=mail');
	expect(await visit('/')).toBe('https://edit.example.com/login');
});

it('finds a page where it was last published', async () => {
	await publish();
	await save_page('news', 'news');
	await backend.save_documents({
		slugs: [{ slug: 'about-us', document_id: 'about', is_active: true, created_at: now }]
	});
	expect(await get_published_path('home')).toBe('/');
	expect(await get_published_path('about')).toBe('/about');
	expect(await get_published_path('news')).toBeNull();
});

it('refuses changes while the site is being published', async () => {
	const states = await get_site_content();
	publish_state().running = true;
	try {
		const refused = { status: 423 };
		await expect(delete_page_document('about')).rejects.toMatchObject(refused);
		await expect(
			set_page_slug('about', { slug: 'renamed', current_slug: 'about' })
		).rejects.toMatchObject(refused);
	} finally {
		publish_state().running = false;
	}
	expect(await get_site_content()).toEqual(states);
	await delete_page_document('about');
});

it('publishes only to a URL on another host than the site you edit', () => {
	const original = env.PUBLISH_ORIGIN;
	const parse = (value: string) => {
		env.PUBLISH_ORIGIN = value;
		return parse_publish_origin();
	};
	expect(parse('https://example.com/')).toBe('https://example.com');
	for (const invalid of ['', 'example.com', 'example.com:8080', 'http://edit.example.com/'])
		expect(parse(invalid)).toBeNull();
	env.PUBLISH_ORIGIN = original;
});

it.each([50, 51, 100])('finds all %i pages, also when a backend ignores batches', async (count) => {
	for (let i = 4; i <= count; i++) await save_page(`page_${i}`, `page-${i}`);
	const batched = await get_site_content();
	expect(Object.keys(batched)).toHaveLength(count + 1);

	const { list_documents } = backend;
	const spy = vi.spyOn(backend, 'list_documents').mockImplementation((type) => {
		if (spy.mock.calls.length > 10) throw new Error('Endless loop');
		return list_documents(type);
	});
	expect(await get_site_content()).toEqual(batched);
	spy.mockRestore();
});
