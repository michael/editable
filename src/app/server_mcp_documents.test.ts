import { afterAll, beforeEach, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';

vi.mock('$app/env/private', () => ({
	LANGUAGES: 'en,de',
	ORIGIN: 'https://example.com'
}));
vi.mock('#lib/server/db_snapshot.js', () => ({ snapshot_if_stale: vi.fn() }));
vi.mock('./services.js', async () => {
	const { DatabaseSync } = await import('node:sqlite');
	const { mkdtempSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const { sqlite_backend } = await import('#lib/server/backends/sqlite_backend.js');
	const { webp_dimensions } = await import('#lib/server/webp.js');
	const sqlite = new DatabaseSync(':memory:');
	const backend = sqlite_backend({
		db: sqlite,
		asset_dir: mkdtempSync(join(tmpdir(), 'editable-assets-'))
	});
	return {
		sqlite,
		backend,
		// Originals count as uploaded; variants must exist.
		asset_exists: async (asset_id: string, variant?: string) =>
			!variant || (await backend.asset_size(asset_id, variant)) !== null,
		asset_webp_dimensions: async (asset_id: string) => {
			const stream = await backend.read_asset(asset_id);
			return stream && webp_dimensions(new Uint8Array(await new Response(stream).arrayBuffer()));
		}
	};
});

import * as services from './services.js';
const { backend, sqlite } = services as unknown as typeof services & { sqlite: DatabaseSync };
import { webp_bytes } from './test_helpers/webp.js';
import { apply_migrations } from './migrations.js';
import { create_default_site } from './default_site.js';
import { combine_page_document, get_doc_from_db } from './server_documents.js';
import {
	create_mcp_page,
	delete_mcp_page,
	read_mcp_document,
	set_mcp_page_url,
	write_mcp_document
} from './server_mcp_documents.js';

const {
	pages: [{ document: default_page_document }],
	banner: default_banner_document,
	nav: default_nav_document,
	footer: default_footer_document
} = create_default_site();

const page_id = default_page_document.document_id;
const banner_id = default_banner_document.document_id;
const nav_id = default_nav_document.document_id;
const footer_id = default_footer_document.document_id;

afterAll(() => (sqlite as DatabaseSync).close());
await apply_migrations(backend as never);

beforeEach(() => {
	for (const table of [
		'documents',
		'site_settings',
		'document_refs',
		'asset_refs',
		'document_slugs',
		'translations'
	])
		sqlite.exec(`DELETE FROM ${table}`);
	sqlite.prepare("INSERT INTO site_settings VALUES ('home_page_id', ?)").run(page_id);
	for (const [type, doc] of [
		['page', default_page_document],
		['banner', default_banner_document],
		['nav', default_nav_document],
		['footer', default_footer_document]
	] as const) {
		sqlite
			.prepare(
				'INSERT INTO documents (document_id, type, data, created_at, updated_at, version) VALUES (?, ?, ?, ?, ?, ?)'
			)
			.run(doc.document_id, type, JSON.stringify(doc), 'v0', 'v0', 'v0');
	}
});

const read = (document = '/', language?: string) => read_mcp_document(document, language);

async function save(edf: string, expected_version?: string) {
	expected_version ??= (await read()).version!;
	return write_mcp_document({ edf, expected_version });
}

function updated_at(document_id: string) {
	return (
		sqlite.prepare('SELECT updated_at FROM documents WHERE document_id = ?').get(document_id) as {
			updated_at: string;
		}
	).updated_at;
}

const page_json = async () => combine_page_document(await get_doc_from_db(page_id));

/** Set the page title, which the default page leaves empty. */
function set_title(edf: string, title: string) {
	return /<title>/.test(edf)
		? edf.replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
		: edf.replace(/^(<page[^>]*>\n)/, `$1\t<title>${title}</title>\n`);
}

/** Add blocks at the end of the page body. */
function append_blocks(edf: string, blocks: string) {
	return edf.replace(/\n\t<\/body>\n<\/page>\n$/, `\n${blocks}\n\t</body>\n</page>\n`);
}

function create(
	document_id: string,
	body = '<prose><body><paragraph>Hello</paragraph></body></prose>',
	slug?: string
) {
	return create_mcp_page({
		edf: `<page id="${document_id}"><title>About us</title><body>${body}</body></page>`,
		slug
	});
}

it('writes only changed documents, versions the result, and skips saves without edits', async () => {
	const { edf, version } = await read();
	expect(edf).toMatch(
		new RegExp(
			`^<page id="${page_id}" banner="${banner_id}" nav="${nav_id}" footer="${footer_id}">`
		)
	);
	expect(edf).not.toContain(`<nav id="${nav_id}"`);
	expect((await save(edf, version!)).version).toBe(version);
	expect(updated_at(page_id)).toBe('v0');

	const result = await save(set_title(edf, 'New &amp; improved'), version!);
	expect(result.version).not.toBe(version);
	expect(await read()).toMatchObject({ version: result.version });
	expect((await page_json()).nodes[page_id].title.content).toBe('New & improved');
	expect(updated_at(page_id)).not.toBe('v0');
	for (const id of [banner_id, nav_id, footer_id]) expect(updated_at(id)).toBe('v0');

	// The returned version continues editing; the version it replaced is stale.
	await save((await read()).edf, result.version);
	await expect(save(edf, version!)).rejects.toThrow('The document changed since it was read');
});

it('fills defaults and assigns ids to new nodes and marks', async () => {
	await save(
		append_blocks(
			(await read()).edf,
			'\t\t<prose><body><paragraph>Hi <strong>there</strong></paragraph></body></prose>'
		)
	);
	const { nodes } = await page_json();
	const paragraph = Object.values(nodes).find((node) => node.content?.content === 'Hi there')!;
	expect(paragraph).toMatchObject({ type: 'paragraph', layout: 'regular' });
	expect(paragraph.id).toMatch(/^[A-Za-z]{23}$/);
	expect(paragraph.content.marks).toEqual([
		{ start_offset: 3, end_offset: 8, node_id: expect.stringMatching(/^[A-Za-z]{23}$/) }
	]);
	expect(nodes[paragraph.content.marks[0].node_id].type).toBe('strong');
	const prose = Object.values(nodes).find((node) => node.body?.nodes.includes(paragraph.id))!;
	expect(prose).toMatchObject({ type: 'prose', layout: 'narrow-left' });
	expect(nodes[page_id].body.nodes.at(-1)).toBe(prose.id);
});

it('drops nodes left out of the document', async () => {
	const { nodes } = await page_json();
	// The last block of a section with several, since a section can't be left empty.
	const { nodes: blocks, marks } = nodes[page_id].body;
	const { end_offset } = marks.findLast(
		(mark: { start_offset: number; end_offset: number }) => mark.end_offset - mark.start_offset > 1
	);
	const removed_id = blocks[end_offset - 1];
	const type = nodes[removed_id].type;
	const element = new RegExp(
		`\\n\\t*<${type} id="${removed_id}"(?:[^>]*/>|[^>]*>[\\s\\S]*?\\n\\t*</${type}>)`
	);
	const { edf } = await read();
	expect(edf).toMatch(element);
	await save(edf.replace(element, ''));
	expect((await page_json()).nodes[removed_id]).toBeUndefined();
	expect((await page_json()).nodes[page_id].body.nodes).not.toContain(removed_id);
});

it('rejects duplicate ids, unsafe links, misplaced marks, and shared reference changes', async () => {
	const { edf, version } = await read();
	const first_block = (await page_json()).nodes[page_id].body.nodes[0];
	const duplicated = append_blocks(
		edf,
		`\t\t<prose id="${first_block}"><body><paragraph>x</paragraph></body></prose>`
	);
	await expect(save(duplicated, version!)).rejects.toThrow('duplicate node id');

	const scripted = append_blocks(
		edf,
		'\t\t<prose><body><paragraph>see <link href=" java\tscript:alert(1)">x</link></paragraph></body></prose>'
	);
	await expect(save(scripted, version!)).rejects.toThrow('Unsafe href');

	await expect(save(set_title(edf, '<strong>Bold</strong>'), version!)).rejects.toThrow(
		'<strong> is not allowed in page.title'
	);

	const moved_nav = edf.replace(`nav="${nav_id}"`, `nav="${footer_id}"`);
	await expect(save(moved_nav, version!)).rejects.toThrow(`Keep nav="${nav_id}" on the page`);
	const dropped_nav = edf.replace(` nav="${nav_id}"`, '');
	await expect(save(dropped_nav, version!)).rejects.toThrow(`Keep nav="${nav_id}" on the page`);

	// A node property as an attribute refers to another document, never to a left-out node.
	const image_id = (await page_json()).nodes[page_id].image;
	const referenced_image = edf
		.replace(/\t<image>\n[^\n]*\n\t<\/image>\n/, '')
		.replace(`<page id="${page_id}"`, `<page id="${page_id}" image="${image_id}"`);
	expect(referenced_image).not.toContain('<image>');
	await expect(save(referenced_image, version!)).rejects.toThrow(
		`${page_id}.image refers to ${image_id}, which is not in this document`
	);
	expect((await read()).version).toBe(version);
});

it('reads and writes shared documents on their own, never inside a page', async () => {
	const nav = await read(nav_id);
	expect(nav).toMatchObject({ document_id: nav_id, page_href: null });
	expect(nav.edf).toMatch(new RegExp(`^<nav id="${nav_id}">`));
	expect((await save(nav.edf, nav.version!)).version).toBe(nav.version);
	expect(updated_at(nav_id)).toBe('v0');

	// Changing a nav link changes the nav document, not the page.
	const page_version = (await read()).version;
	const edited = nav.edf.replace(
		/<nav_link id="(\w+)" href="[^"]*" target="_self">(\s*)<label>[^<]*<\/label>/,
		'<nav_link id="$1" href="/about" target="_self">$2<label>Renamed</label>'
	);
	expect(edited).not.toBe(nav.edf);
	const written = await save(edited, nav.version!);
	expect(written).toEqual({ ok: true, document_id: nav_id, version: (await read(nav_id)).version });
	expect(updated_at(nav_id)).not.toBe('v0');
	expect(updated_at(page_id)).toBe('v0');
	expect(JSON.stringify(await get_doc_from_db(nav_id))).toContain('Renamed');
	// A page's version covers its shared documents, so pages read before the edit are stale.
	expect((await read()).version).not.toBe(page_version);

	// The nav cannot be written as part of a page or as another type.
	const { edf, version } = await read();
	const nav_inside = edf
		.replace(` nav="${nav_id}"`, '')
		.replace('\t<body>', `\t<nav>\n${(await read(nav_id)).edf}\t</nav>\n\t<body>`);
	await expect(save(nav_inside, version!)).rejects.toThrow(`read_document ${nav_id}`);
	await expect(
		save(`<footer id="${nav_id}"><body></body></footer>`, (await read(nav_id)).version!)
	).rejects.toThrow(`${nav_id} is a nav`);

	// Shared documents are translated on their own too.
	const de = await read(nav_id, 'de');
	const translated = await write_mcp_document({
		edf: de.edf.replace('<label>Renamed</label>', '<label>Umbenannt</label>'),
		expected_version: de.version!,
		language: 'de'
	});
	expect(translated).toMatchObject({ ok: true, document_id: nav_id, language: 'de' });
	expect((await read(nav_id, 'de')).edf).toContain('<label>Umbenannt</label>');
	expect((await read(nav_id)).edf).toContain('<label>Renamed</label>');
});

it('creates pages linked to the shared documents with a slug from the title', async () => {
	const result = await create('about');
	expect(result).toMatchObject({ page_href: '/about-us', title: 'About us' });
	const { edf, version } = await read('/about-us');
	expect(version).toBe(result.version);
	expect(edf).toContain(`nav="${nav_id}"`);
	// The empty preview image states every value, defaults included.
	expect(edf).toMatch(
		/<image>\n\t\t<image id="[A-Za-z]{23}" src="" mime_type="" width="0" height="0" alt="" focal_point_x="0.5" focal_point_y="0.5" scale="1" object_fit="contain"\/>\n\t<\/image>/
	);
	expect((await create('about_again')).page_href).toBe('/about-us-2');
	// Editable's own routes keep their paths.
	expect((await create('routed', undefined, 'mcp')).page_href).toBe('/mcp-2');

	await expect(create('about')).rejects.toThrow('already exists');
	await expect(create_mcp_page({ edf: '<page><title>No id</title></page>' })).rejects.toThrow(
		'needs an id attribute'
	);
	await expect(
		create('clash', `<prose id="${nav_id}"><body><paragraph>x</paragraph></body></prose>`)
	).rejects.toThrow('belong to the shared banner, navigation, or footer');
});

it('resolves documents by path, URL, language prefix, old slug, and id', async () => {
	await create('about');
	sqlite.prepare("INSERT INTO document_slugs VALUES ('old-about', 'about', 0, 'v0')").run();

	for (const page of [
		'/about-us',
		'about',
		'https://www.example.com/about-us?ref=1#top',
		'/old-about/'
	])
		expect((await read_mcp_document(page)).page_href).toBe('/about-us');
	// A language prefix reads that language's version.
	expect((await read_mcp_document('/de/old-about')).page_href).toBe('/de/about-us');
	expect((await read_mcp_document('https://example.com/de')).page_href).toBe('/de');
	await expect(read_mcp_document('/missing')).rejects.toThrow('Document not found: /missing');
});

it('moves a page to a new URL, keeping the old one and following links', async () => {
	await create('about');
	await create(
		'contact',
		'<prose><body><paragraph><link href="/about-us">About</link></paragraph></body></prose>'
	);

	const moved = await set_mcp_page_url({ document: '/about-us', slug: 'Our Team' });
	expect(moved).toMatchObject({ document_id: 'about', page_href: '/our-team' });
	expect(moved.version).toBe((await read('/our-team')).version);
	expect((await read('/about-us')).page_href).toBe('/our-team');
	expect((await read('contact')).edf).toContain('href="/our-team"');

	for (const [document, slug, message] of [
		['/', 'start', 'home page URL cannot be changed'],
		['about', 'about-us-2', 'already in use by another page'],
		['about', 'mcp', 'reserved by Editable'],
		['about', '', 'cannot be empty'],
		[nav_id, 'navigation', 'Only pages have a URL'],
		['/missing', 'found', 'Document not found']
	])
		await expect(set_mcp_page_url({ document, slug })).rejects.toThrow(message);
});

it('deletes pages and names the documents that still link to them', async () => {
	await create('about');
	await create(
		'contact',
		'<prose><body><paragraph><link href="/about-us">About</link></paragraph></body></prose>'
	);

	expect(await delete_mcp_page({ document: '/about-us' })).toEqual({
		ok: true,
		document_id: 'about',
		linked_from: ['contact']
	});
	await expect(read('/about-us')).rejects.toThrow('Document not found');
	await expect(delete_mcp_page({ document: '/' })).rejects.toThrow('home page cannot be deleted');
	await expect(delete_mcp_page({ document: nav_id })).rejects.toThrow('shared');
});

it('reads and saves translations without structural changes', async () => {
	await create('about');
	const de = await read('/de/about-us');
	expect(de).toMatchObject({ page_href: '/de/about-us', language: 'de', languages: ['en', 'de'] });
	const translate = (edf: string, expected_version: string) =>
		write_mcp_document({ edf, expected_version, language: 'de' });

	const saved = await translate(set_title(de.edf, 'Über uns'), de.version!);
	expect(saved).toMatchObject({ page_href: '/de/about-us', title: 'Über uns' });
	expect(await read('about', 'de')).toMatchObject({ version: saved.version });
	expect((await read('/about-us')).edf).toContain('<title>About us</title>');
	expect((await read('/de/about-us')).edf).toContain('<title>Über uns</title>');

	const restructured = (await read('/de/about-us')).edf.replace(
		/<body>[\s\S]*<\/body>/,
		'<body></body>'
	);
	await expect(translate(restructured, saved.version)).rejects.toThrow(
		'Translations can save text, inline formatting, and media only'
	);
	await expect(read('/about-us', 'fr')).rejects.toThrow('Language fr is not enabled');

	// Text equal to the main language removes the translation.
	await translate(set_title((await read('/de/about-us')).edf, 'About us'), saved.version);
	expect(sqlite.prepare('SELECT value FROM translations').all()).toEqual([]);
});

it('requires new images to match their file and have every variant', async () => {
	const asset_id = `${'a'.repeat(64)}.webp`;
	await backend.write_asset(asset_id, webp_bytes(1000, 500));
	const figure = (width: number) =>
		`\t\t<figure id="figure"><media><image id="figure_image" src="${asset_id}" mime_type="image/webp" width="${width}" height="500"/></media></figure>`;
	const { edf, version } = await read();

	await expect(save(append_blocks(edf, figure(1000)), version!)).rejects.toThrow(
		'is missing variants 320, 640'
	);
	for (const width of [320, 640]) {
		await backend.write_asset(asset_id, webp_bytes(width, width / 2), `w${width}.webp`);
	}
	await expect(save(append_blocks(edf, figure(1200)), version!)).rejects.toThrow('do not match');
	await save(append_blocks(edf, figure(1000)), version!);
	expect((await read()).edf).toContain(`<image id="figure_image" src="${asset_id}"`);
});
