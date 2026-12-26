import { expect, test, vi } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { validate_document } from 'svedit';
import { document_schema } from './document_schema.js';
import { create_default_site } from './default_site.js';
import { collect_asset_ids } from '#lib/asset_references.js';
import { export_default_site } from './default_site_export.js';
import { migrate } from './migrations.js';
import * as services from './services.js';

const {
	banner: default_banner_document,
	footer: default_footer_document,
	nav: default_nav_document,
	pages: default_pages
} = create_default_site();

vi.mock('$app/env/private', () => ({ ORIGIN: 'https://example.com', LANGUAGES: 'en' }));
vi.mock('./services.js', async () => {
	const { DatabaseSync } = await import('node:sqlite');
	const { mkdtempSync } = await import('node:fs');
	const { tmpdir } = await import('node:os');
	const { join } = await import('node:path');
	const { sqlite_backend } = await import('#lib/server/backends/sqlite_backend.js');
	return {
		backend: sqlite_backend({
			db: new DatabaseSync(':memory:'),
			asset_dir: mkdtempSync(join(tmpdir(), 'editable-assets-'))
		})
	};
});

// The files in src/app/default_site follow the current schema, so a schema change that breaks
// them fails here.
test('every default page is valid with the shared documents', () => {
	const shared = [default_banner_document, default_nav_document, default_footer_document];
	for (const { document } of default_pages) {
		const nodes = Object.assign({}, ...shared.map((doc) => doc.nodes), document.nodes);
		expect(() =>
			validate_document({ document_id: document.document_id, nodes }, document_schema)
		).not.toThrow();
	}
});

// Uploaded files live in a site's data, so a new site would not have them.
test('the default site uses no uploaded files', () => {
	const documents = [
		default_banner_document,
		default_nav_document,
		default_footer_document,
		...default_pages.map(({ document }) => document)
	];
	expect([...collect_asset_ids(documents)]).toEqual([]);
});

test('every internal link leads to a default page, and a block on it, or a route', () => {
	const pages = new Map(default_pages.map(({ slug, document }) => [`/${slug ?? ''}`, document]));
	const routes = new Set(['/login', '/design-system']);
	const documents = [
		default_banner_document,
		default_nav_document,
		default_footer_document,
		...default_pages.map(({ document }) => document)
	];
	for (const document of documents) {
		for (const node of Object.values(document.nodes)) {
			const href = node.href;
			if (typeof href !== 'string' || !href.startsWith('/')) continue;
			const [path, block] = href.split('#');
			expect(pages.has(path) || routes.has(href), `${href} in ${node.type}`).toBe(true);
			if (block) expect(pages.get(path)?.nodes[block], `${href} in ${node.type}`).toBeDefined();
		}
	}
});

test('a new site exports as the files it was seeded from', async () => {
	await migrate(services.backend as never);
	const files = await export_default_site();
	const dir = 'src/app/default_site';
	expect([...files.keys()].sort()).toEqual(
		readdirSync(dir)
			.filter((name) => name.endsWith('.edf'))
			.sort()
	);
	for (const [name, edf] of files) expect(edf, name).toBe(readFileSync(`${dir}/${name}`, 'utf8'));
});
