import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { fill_document_defaults, type Document } from 'svedit';
import { document_schema } from './document_schema.js';
import { property_payload } from './translations.js';
import { create_default_site } from './default_site.js';

const {
	pages: [{ document: default_page_document }],
	banner: default_banner_document,
	nav: default_nav_document,
	footer: default_footer_document
} = create_default_site();

// The home page with the banner, nav, and footer stitched in, as pages reach the editor.
const default_site_document = {
	document_id: default_page_document.document_id,
	nodes: {
		...default_page_document.nodes,
		...default_banner_document.nodes,
		...default_nav_document.nodes,
		...default_footer_document.nodes
	}
};

vi.mock('$app/env/private', () => ({
	LANGUAGES: 'en,de',
	ORIGIN: 'https://example.com',
	ADMIN_PASSWORD: 'test',
	NODE_ENV: 'test'
}));
vi.mock('$app/server', () => ({
	getRequestEvent: () => ({
		locals: { user: { username: 'admin', name: 'Admin' }, is_editor: true }
	}),
	query: (schema_or_callback: object, callback?: object) =>
		Object.assign(callback ?? schema_or_callback, { __: { type: 'query' } }),
	command: (schema_or_callback: object, callback?: object) =>
		Object.assign(callback ?? schema_or_callback, { __: { type: 'command' } })
}));
vi.mock('#lib/server/db_snapshot.js', () => ({ snapshot_if_stale: vi.fn() }));
vi.mock('./services.js', async () => {
	const { DatabaseSync } = await import('node:sqlite');
	const { mkdtempSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { sqlite_backend } = await import('#lib/server/backends/sqlite_backend.js');
	const sqlite = new DatabaseSync(':memory:');
	const asset_dir = mkdtempSync(`${tmpdir()}/editable-assets-`);
	return {
		sqlite,
		backend: sqlite_backend({ db: sqlite, asset_dir }),
		asset_exists: vi.fn(async () => true)
	};
});

import * as services from './services.js';
const { sqlite, backend } = services as unknown as typeof services & { sqlite: DatabaseSync };
import { default_site } from './server_site.js';
import { update_page_slug, delete_page, save_page, get_page_browser_data } from './api.remote.js';
import { get_sitemap_entries } from './page_browser_data.js';
import { warn_about_language_slug_collisions } from './server_language_slugs.js';
import { document_refs_of, get_document_versions, slug_targets } from './server_documents.js';
import { apply_migrations } from './migrations.js';
import * as markdown_registry from './markdown/registry.js';

// With no site set by a host, the code under test uses the deployment's own.
const { languages } = default_site;

it('publishes localized sitemap URLs with translation dates while excluding hidden pages and redirects', async () => {
	// A Markdown page at /manual shadows the database page with that slug.
	vi.spyOn(markdown_registry, 'get_markdown_page_pathnames').mockReturnValue(['/manual']);
	vi.spyOn(markdown_registry, 'is_reserved_markdown_slug').mockImplementation(
		(slug) => slug === 'manual'
	);
	const insert_doc = sqlite.prepare(
		'INSERT INTO documents (document_id, type, data, updated_at) VALUES (?, ?, ?, ?)'
	);
	for (const doc of [
		default_page_document,
		default_banner_document,
		default_nav_document,
		default_footer_document
	])
		insert_doc.run(
			doc.document_id,
			doc.nodes[doc.document_id].type,
			JSON.stringify(doc),
			'2026-10-01T00:00:00Z'
		);
	sqlite
		.prepare('INSERT INTO site_settings VALUES (?, ?)')
		.run('home_page_id', default_page_document.document_id);
	sqlite
		.prepare('UPDATE documents SET updated_at = ? WHERE document_id = ?')
		.run('2026-10-02T00:00:00Z', default_nav_document.document_id);
	const insert_slug = sqlite.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)');
	// The nav links to every listed page; references are read from its content.
	const nav = structuredClone(default_nav_document) as Document;
	const nav_links = Object.values(nav.nodes).filter((node) => node.type === 'nav_link');
	for (const slug of ['about', 'de', 'manual', 'unlisted']) {
		const doc = structuredClone(default_page_document);
		const root = doc.nodes[doc.document_id];
		delete doc.nodes[doc.document_id];
		doc.document_id = `${slug}-page`;
		doc.nodes[doc.document_id] = {
			...root,
			id: doc.document_id,
			body: { nodes: [], marks: [], annotations: [] }
		};
		insert_doc.run(doc.document_id, 'page', JSON.stringify(doc), '2026-10-01T00:00:00Z');
		insert_slug.run(slug, doc.document_id, 1, 'now');
		if (slug !== 'unlisted') nav_links.shift()!.href = `/${slug}`;
	}
	sqlite
		.prepare('UPDATE documents SET data = ? WHERE document_id = ?')
		.run(JSON.stringify(nav), nav.document_id);
	await backend.save_documents({ document_refs: [document_refs_of(nav, await slug_targets())] });
	insert_slug.run('old-about', 'about-page', 0, 'now');
	for (const [document_id, language, date] of [
		['about-page', 'de', '2026-10-03T00:00:00Z'],
		[default_nav_document.document_id, 'de', '2026-10-04T00:00:00Z'],
		['about-page', 'es', '2026-10-05T00:00:00Z']
	])
		sqlite
			.prepare(
				'INSERT INTO translations (document_id, language, value, updated_at) VALUES (?, ?, ?, ?)'
			)
			.run(document_id, language, '{}', date);
	const entries = await get_sitemap_entries();
	expect(entries.map((entry) => entry.path).sort()).toEqual([
		'/',
		'/about',
		'/de',
		'/de/about',
		'/manual'
	]);
	// Only the page's own edits count, not those to the nav it shares with every page.
	expect(entries.find((entry) => entry.path === '/about')?.lastmod).toBe(
		'2026-10-01T00:00:00.000Z'
	);
	expect(entries.find((entry) => entry.path === '/de/about')?.lastmod).toBe(
		'2026-10-03T00:00:00.000Z'
	);
	expect(entries.find((entry) => entry.path === '/about')?.alternates).toEqual(
		entries.find((entry) => entry.path === '/de/about')?.alternates
	);
	languages.splice(0);
	const disabled = await get_sitemap_entries();
	expect(disabled.some((entry) => entry.path === '/de/about')).toBe(false);
	expect(disabled.find((entry) => entry.path === '/about')).toMatchObject({
		alternates: [],
		lastmod: '2026-10-01T00:00:00.000Z'
	});
});

// The mocked services export a real database.
afterAll(() => (sqlite as unknown as DatabaseSync).close());
await apply_migrations(backend as never);
beforeEach(() => {
	vi.restoreAllMocks();
	languages.splice(0, languages.length, 'en', 'de');
	for (const table of [
		'documents',
		'site_settings',
		'document_refs',
		'asset_refs',
		'document_slugs',
		'translations'
	])
		sqlite.exec(`DELETE FROM ${table}`);
});

it.each([' DE ', 'index', '404'])(
	'rejects the reserved slug "%s" without changing the page or its links',
	async (slug) => {
		const page = structuredClone(default_page_document);
		sqlite
			.prepare('INSERT INTO documents (document_id, type, data) VALUES (?, ?, ?)')
			.run(page.document_id, 'page', JSON.stringify(page));
		sqlite
			.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)')
			.run('about', page.document_id, 1, 'now');
		expect(await update_page_slug({ document_id: page.document_id, slug })).toMatchObject({
			ok: false,
			code: 'page_url_reserved'
		});
		expect(
			sqlite.prepare('SELECT slug FROM document_slugs WHERE is_active = 1').get()
		).toMatchObject({
			slug: 'about'
		});
		expect(sqlite.prepare('SELECT data FROM documents').get()).toMatchObject({
			data: JSON.stringify(page)
		});
	}
);

it('renames a page without marking any document as modified', async () => {
	const insert_doc = sqlite.prepare(
		'INSERT INTO documents (document_id, type, data, updated_at) VALUES (?, ?, ?, ?)'
	);
	const saved_at = '2026-10-01T00:00:00Z';
	for (const [document_id, href] of [
		['about-page', null],
		['linking-page', '/about'],
		['other-page', '/elsewhere']
	] as const) {
		const doc = structuredClone(default_page_document) as {
			document_id: string;
			nodes: Record<string, any>;
		};
		const root = doc.nodes[doc.document_id];
		delete doc.nodes[doc.document_id];
		doc.document_id = document_id;
		doc.nodes[document_id] = { ...root, id: document_id };
		if (href) doc.nodes.link = { id: 'link', type: 'button', href };
		insert_doc.run(document_id, 'page', JSON.stringify(doc), saved_at);
	}
	sqlite
		.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)')
		.run('about', 'about-page', 1, 'now');

	expect(await update_page_slug({ document_id: 'about-page', slug: 'about-us' })).toMatchObject({
		ok: true
	});
	const rows = sqlite
		.prepare('SELECT document_id, data, updated_at FROM documents ORDER BY document_id')
		.all() as { document_id: string; data: string; updated_at: string }[];
	expect(rows.map((row) => row.updated_at)).toEqual([saved_at, saved_at, saved_at]);
	expect(JSON.parse(rows[1].data).nodes.link.href).toBe('/about-us');
});

it('flags language collisions in the page browser and clears the flag after renaming', async () => {
	const page = structuredClone(default_page_document);
	sqlite
		.prepare('INSERT INTO documents (document_id, type, data) VALUES (?, ?, ?)')
		.run(page.document_id, 'page', JSON.stringify(page));
	sqlite
		.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)')
		.run('de', page.document_id, 1, 'now');
	const browser = await get_page_browser_data('https://example.com/');
	expect(browser.page_forest[0]).toMatchObject({
		document_id: page.document_id,
		slug: 'de',
		shadowed_by_language: true,
		shadowed_by_markdown: false
	});
	languages.splice(0);
	expect((await get_page_browser_data('https://example.com/')).page_forest[0]).toMatchObject({
		shadowed_by_language: false
	});
	languages.push('en', 'de');
	expect(
		await update_page_slug({ document_id: page.document_id, slug: 'spanish-page' })
	).toMatchObject({
		ok: true
	});
	expect((await get_page_browser_data('https://example.com/')).page_forest[0]).toMatchObject({
		document_id: page.document_id,
		slug: 'spanish-page',
		shadowed_by_language: false
	});
});

it.each([
	{ configured: ['en', 'de'], title: 'De', expected: 'de-3' },
	{ configured: ['en', 'de'], title: 'En', expected: 'en' },
	{ configured: [], title: 'De', expected: 'de' }
])(
	'generates an available page URL with languages $configured and title $title',
	async ({ configured, title, expected }) => {
		languages.splice(0, languages.length, ...configured);
		const page = structuredClone(default_site_document);
		page.nodes[page.document_id].title = { content: title, marks: [], annotations: [] };
		sqlite
			.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)')
			.run('de-2', 'other-page', 1, 'now');
		expect(
			await save_page({ ...page, create: true, loaded_versions: {}, changed: [page.document_id] })
		).toMatchObject({
			ok: true,
			slug: expected
		});
	}
);

it('warns about active pages, historical redirects, and markdown language collisions at startup', async () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	vi.spyOn(markdown_registry, 'get_markdown_page_pathnames').mockReturnValue(['/de', '/manual']);
	sqlite
		.prepare('INSERT INTO documents (document_id, type, data) VALUES (?, ?, ?)')
		.run('page', 'page', '{}');
	const insert = sqlite.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)');
	insert.run('de', 'page', 1, 'now');
	insert.run('es', 'page', 0, 'now');
	insert.run('en', 'page', 0, 'now');
	languages.push('es');
	await warn_about_language_slug_collisions();
	expect(warn.mock.calls.map(([message]) => message)).toEqual([
		expect.stringContaining('Page "/de" (page)'),
		expect.stringContaining('Historical redirect "/es" (page)'),
		expect.stringContaining('Markdown page "/de"')
	]);
	warn.mockClear();
	languages.splice(0);
	await warn_about_language_slug_collisions();
	expect(warn).not.toHaveBeenCalled();
	expect(sqlite.prepare('SELECT slug FROM document_slugs').all()).toHaveLength(3);
});

it.each([false, true])(
	'rewrites stored language links with multilingual disabled=%s',
	async (disabled) => {
		if (disabled) languages.splice(0);
		const page = fill_document_defaults(structuredClone(default_page_document), document_schema);
		const id = page.document_id;
		page.nodes['original_link'] = { id: 'original_link', type: 'link', href: '/fr/about' };
		sqlite
			.prepare('INSERT INTO documents (document_id, type, data) VALUES (?, ?, ?)')
			.run(id, 'page', JSON.stringify(page));
		sqlite
			.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)')
			.run('about', id, 1, '2026-10-02T00:00:00.000Z');
		for (const language of ['de', 'fr']) {
			const map = {
				[id]: {
					title: { content: 'Translated title', marks: [], annotations: [], nodes: {} },
					description: {
						content: 'About',
						marks: [{ start_offset: 0, end_offset: 5, node_id: 'translated_link' }],
						annotations: [],
						nodes: {
							translated_link: {
								id: 'translated_link',
								type: 'link',
								href: '/fr/about?ref=test#anchor',
								target: '_self'
							}
						}
					}
				}
			};
			sqlite
				.prepare(
					'INSERT INTO translations (document_id, language, value, updated_at) VALUES (?, ?, ?, ?)'
				)
				.run(id, language, JSON.stringify(map), '2026-10-02T00:00:00.000Z');
		}
		const result = await update_page_slug({ document_id: id, slug: 'updated' });
		expect(result).toMatchObject({ ok: true, page_href: '/updated' });
		const original_row = sqlite
			.prepare('SELECT data FROM documents WHERE document_id = ?')
			.get(id) as {
			data: string;
		};
		expect(JSON.parse(original_row.data).nodes.original_link.href).toBe('/fr/updated');
		for (const language of ['de', 'fr']) {
			const row = sqlite
				.prepare('SELECT value FROM translations WHERE document_id = ? AND language = ?')
				.get(id, language) as { value: string };
			const map = JSON.parse(row.value);
			expect(map[id].description.nodes.translated_link.href).toBe('/fr/updated?ref=test#anchor');
			expect(map[id].title.content).toBe('Translated title');
		}
	}
);

it('deletes all stored translations with the original page when multilingual support is disabled', async () => {
	languages.splice(0);
	const page = fill_document_defaults(structuredClone(default_page_document), document_schema);
	const id = page.document_id;
	sqlite
		.prepare('INSERT INTO documents (document_id, type, data) VALUES (?, ?, ?)')
		.run(id, 'page', JSON.stringify(page));
	for (const language of ['de', 'es']) {
		sqlite
			.prepare(
				'INSERT INTO translations (document_id, language, value, updated_at) VALUES (?, ?, ?, ?)'
			)
			.run(
				id,
				language,
				JSON.stringify({
					[id]: { title: { content: 'Translated', nodes: {}, marks: [], annotations: [] } }
				}),
				'now'
			);
	}
	await delete_page({ document_id: id });
	expect(sqlite.prepare('SELECT * FROM translations').all()).toEqual([]);
	expect(sqlite.prepare('SELECT * FROM documents').all()).toEqual([]);
});

it('leads links on other pages and translations to a block renamed in a save', async () => {
	const insert_doc = sqlite.prepare(
		'INSERT INTO documents (document_id, type, data) VALUES (?, ?, ?)'
	);
	for (const doc of [default_banner_document, default_nav_document, default_footer_document])
		insert_doc.run(doc.document_id, doc.nodes[doc.document_id].type, JSON.stringify(doc));
	// The page ends with a captioned figure, whose caption is translated into German.
	const block_id = 'xK3vQ9figure';
	const page = structuredClone(default_page_document) as Document;
	page.nodes[page.document_id].body.nodes.push(block_id);
	page.nodes[block_id] = {
		id: block_id,
		type: 'captioned_figure',
		media: 'figure_image',
		caption: { content: 'Hello', marks: [], annotations: [] }
	};
	page.nodes.figure_image = { id: 'figure_image', type: 'image' };
	const filled = fill_document_defaults(page, document_schema);
	insert_doc.run(page.document_id, 'page', JSON.stringify(filled));
	const insert_slug = sqlite.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)');
	insert_slug.run('about', page.document_id, 1, 'now');
	insert_slug.run('old-about', page.document_id, 0, 'now');
	const insert_translation = sqlite.prepare(
		'INSERT INTO translations (document_id, language, value, updated_at) VALUES (?, ?, ?, ?)'
	);
	insert_translation.run(
		page.document_id,
		'de',
		JSON.stringify({
			[block_id]: {
				caption: { ...property_payload(filled, block_id, 'caption'), content: 'Hallo' }
			}
		}),
		'now'
	);

	// Another page links to the block, through the active slug and an old one in German, and to a
	// link in the shared nav.
	const nav_link_id = default_nav_document.nodes.nav_1.middle_items.nodes[0];
	const linking = {
		document_id: 'linking-page',
		nodes: {
			'linking-page': { ...page.nodes[page.document_id], id: 'linking-page' },
			to_block: { id: 'to_block', type: 'button', href: `/about#${block_id}` },
			through_old_slug: {
				id: 'through_old_slug',
				type: 'button',
				href: `/de/old-about#${block_id}`
			},
			elsewhere: { id: 'elsewhere', type: 'button', href: `/elsewhere#${block_id}` },
			to_nav_link: { id: 'to_nav_link', type: 'button', href: `/about#${nav_link_id}` }
		}
	};
	insert_doc.run(linking.document_id, 'page', JSON.stringify(linking));

	// The editor renames the block and saves the page with its banner, nav, and footer.
	const nodes: Document['nodes'] = {
		...filled.nodes,
		...default_banner_document.nodes,
		...default_nav_document.nodes,
		...default_footer_document.nodes
	};
	nodes.welcome = { ...nodes[block_id], id: 'welcome' };
	delete nodes[block_id];
	const root = structuredClone(nodes[page.document_id]);
	root.body.nodes[root.body.nodes.indexOf(block_id)] = 'welcome';
	nodes[page.document_id] = root;
	// A block of the shared nav, which links can't name, renamed by hand.
	nodes.menu = { ...nodes[nav_link_id], id: 'menu' };
	delete nodes[nav_link_id];
	const nav = structuredClone(nodes.nav_1);
	nav.middle_items.nodes[nav.middle_items.nodes.indexOf(nav_link_id)] = 'menu';
	nodes.nav_1 = nav;
	expect(
		await save_page({
			document_id: page.document_id,
			nodes,
			loaded_versions: (await get_document_versions(page.document_id))!,
			changed: [page.document_id, 'nav_1'],
			anchor_renames: [
				{ from: block_id, to: 'welcome' },
				{ from: nav_link_id, to: 'menu' }
			]
		})
	).toMatchObject({ ok: true });

	const stored = await backend.get_document('linking-page');
	expect(stored!.data.nodes.to_block.href).toBe('/about#welcome');
	expect(stored!.data.nodes.through_old_slug.href).toBe('/de/old-about#welcome');
	expect(stored!.data.nodes.elsewhere.href).toBe(`/elsewhere#${block_id}`);
	expect(stored!.data.nodes.to_nav_link.href).toBe(`/about#${nav_link_id}`);
	const [translation] = await backend.list_translations({ document_ids: [page.document_id] });
	expect(JSON.parse(translation.value).welcome.caption.content).toBe('Hallo');
});

/** The default page at /about with its shared documents, as an editor would send it. */
async function about_page() {
	const insert_doc = sqlite.prepare(
		'INSERT INTO documents (document_id, type, data) VALUES (?, ?, ?)'
	);
	for (const doc of [default_banner_document, default_nav_document, default_footer_document])
		insert_doc.run(doc.document_id, doc.nodes[doc.document_id].type, JSON.stringify(doc));
	const page = fill_document_defaults(
		structuredClone(default_page_document) as Document,
		document_schema
	);
	insert_doc.run(page.document_id, 'page', JSON.stringify(page));
	sqlite
		.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)')
		.run('about', page.document_id, 1, 'now');
	return {
		document_id: page.document_id,
		nodes: {
			...page.nodes,
			...default_banner_document.nodes,
			...default_nav_document.nodes,
			...default_footer_document.nodes
		},
		loaded_versions: (await get_document_versions(page.document_id))!,
		changed: [page.document_id]
	};
}

it('moves a page to the URL chosen in a save, keeping the old one as a redirect', async () => {
	const input = await about_page();
	expect(await save_page({ ...input, slug: 'About Us' })).toMatchObject({
		ok: true,
		slug: 'about-us'
	});
	expect(await backend.resolve_slug('about')).toMatchObject({
		document_id: input.document_id,
		is_active: false,
		active_slug: 'about-us'
	});
});

it('refuses a URL in use by another page before saving anything', async () => {
	const input = await about_page();
	sqlite
		.prepare('INSERT INTO document_slugs VALUES (?, ?, ?, ?)')
		.run('taken', 'other-page', 1, 'now');
	const before = await get_document_versions(input.document_id);
	expect(await save_page({ ...input, slug: 'taken' })).toMatchObject({
		ok: false,
		code: 'page_url_used_by_other_page'
	});
	expect(await get_document_versions(input.document_id)).toEqual(before);
	expect(await backend.get_active_slug(input.document_id)).toBe('about');
});

it('refuses a taken URL for a new page instead of picking another', async () => {
	const input = await about_page();
	const page = structuredClone(default_page_document) as Document;
	const root = page.nodes[page.document_id];
	delete page.nodes[page.document_id];
	page.document_id = 'new-page';
	page.nodes['new-page'] = { ...root, id: 'new-page' };
	expect(
		await save_page({
			document_id: 'new-page',
			nodes: { ...input.nodes, ...page.nodes },
			create: true,
			loaded_versions: input.loaded_versions,
			changed: ['new-page'],
			slug: 'about'
		})
	).toMatchObject({ ok: false, code: 'page_url_taken' });
	expect(await backend.get_document('new-page')).toBeNull();
});
