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
import { publish_state } from '#app/server_publisher.js';
import { apply_migrations } from './migrations.js';
import { create_default_site } from './default_site.js';
import {
	combine_page_document,
	get_doc_from_db,
	persist_document,
	VersionConflictError
} from './server_documents.js';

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

const version = (document_id: string) =>
	(
		sqlite.prepare('SELECT version FROM documents WHERE document_id = ?').get(document_id) as {
			version: string;
		}
	).version;

/** Saves a changed navigation elsewhere, as another editor would. */
function change_nav_elsewhere() {
	const nav = structuredClone(default_nav_document);
	(nav.nodes[nav_id] as Record<string, unknown>).saved_elsewhere = true;
	sqlite
		.prepare("UPDATE documents SET data = ?, version = 'elsewhere' WHERE document_id = ?")
		.run(JSON.stringify(nav), nav_id);
}

/** The page as an editor loaded it, with a changed title. */
async function edited_page() {
	const { nodes } = await combine_page_document(await get_doc_from_db(page_id));
	nodes[page_id].title = { content: 'Edited', marks: [], annotations: [] };
	return nodes;
}

const loaded = { [page_id]: 'v0', [banner_id]: 'v0', [nav_id]: 'v0', [footer_id]: 'v0' };

it('saves what an edit changed, leaving documents saved meanwhile as they are', async () => {
	const nodes = await edited_page();
	change_nav_elsewhere();
	await persist_document(page_id, nodes, { edit: { loaded_versions: loaded, changed: [page_id] } });
	expect(version(page_id)).not.toBe('v0');
	expect(version(nav_id)).toBe('elsewhere');
	expect((await get_doc_from_db(nav_id)).nodes[nav_id].saved_elsewhere).toBe(true);
	expect(version(footer_id)).toBe('v0');
	expect(version(banner_id)).toBe('v0');
});

it('refuses a save when a document it changed was saved meanwhile', async () => {
	const nodes = await edited_page();
	change_nav_elsewhere();
	await expect(
		persist_document(page_id, nodes, {
			edit: { loaded_versions: loaded, changed: [page_id, nav_id] }
		})
	).rejects.toThrow(VersionConflictError);
	expect(version(page_id)).toBe('v0');
});

it('refuses a save when the page itself was saved meanwhile', async () => {
	const nodes = await edited_page();
	sqlite.prepare("UPDATE documents SET version = 'elsewhere' WHERE document_id = ?").run(page_id);
	await expect(
		persist_document(page_id, nodes, { edit: { loaded_versions: loaded, changed: [] } })
	).rejects.toThrow(VersionConflictError);
});

it('refuses a save while the site is being published', async () => {
	const nodes = await edited_page();
	publish_state().running = true;
	try {
		await expect(persist_document(page_id, nodes)).rejects.toMatchObject({ status: 423 });
	} finally {
		publish_state().running = false;
	}
	expect(version(page_id)).toBe('v0');
});

it('refuses a save when the page was deleted meanwhile', async () => {
	const nodes = await edited_page();
	sqlite.prepare('DELETE FROM documents WHERE document_id = ?').run(page_id);
	await expect(
		persist_document(page_id, nodes, { edit: { loaded_versions: loaded, changed: [page_id] } })
	).rejects.toThrow(VersionConflictError);
	expect(sqlite.prepare('SELECT 1 FROM documents WHERE document_id = ?').get(page_id)).toBe(
		undefined
	);
});

it('still saves a change the editor left out of its list, when nobody else saved there', async () => {
	const nodes = await edited_page();
	nodes[footer_id] = { ...nodes[footer_id], missed: true };
	await persist_document(page_id, nodes, { edit: { loaded_versions: loaded, changed: [page_id] } });
	expect((await get_doc_from_db(footer_id)).nodes[footer_id].missed).toBe(true);
});
