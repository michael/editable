import { expect, test, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { validate_document } from 'svedit';
import { document_schema } from './document_schema.js';
import { collect_asset_ids } from '#lib/asset_references.js';
import {
	default_banner_document,
	default_footer_document,
	default_nav_document
} from './default_site.js';
import { page_template_document, page_templates } from './page_templates.js';
import { create_duplicate_doc } from './new_page.js';
import { create_mcp_page } from './server_mcp_documents.js';
import { export_page_template } from './default_site_export.js';
import { migrate } from './migrations.js';
import * as services from './services.js';

vi.mock('$app/env/private', () => ({ ORIGIN: 'https://example.com', LANGUAGES: 'en' }));
vi.mock('#lib/server/db_snapshot.js', () => ({ snapshot_if_stale: vi.fn() }));
// Pages here may name images that were never uploaded.
vi.mock('./server_mcp_images.js', () => ({ assert_uploaded_images: async () => {} }));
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

const shared_documents = {
	banner_document: default_banner_document,
	nav_document: default_nav_document,
	footer_document: default_footer_document
};

// The files in src/app/page_templates follow the current schema, so a schema change that
// breaks them fails here.
test('a new page from every template is valid', () => {
	expect(page_templates.length).toBeGreaterThan(0);
	for (const { name } of page_templates) {
		const document = create_duplicate_doc(page_template_document(name)!, shared_documents);
		expect(() => validate_document(document, document_schema), name).not.toThrow();
	}
});

// Uploaded files live in a site's data, so another site would not have them.
test('templates use no uploaded files', () => {
	const documents = page_templates.map(({ name }) => page_template_document(name)!);
	expect([...collect_asset_ids(documents)]).toEqual([]);
});

test('a page created from a template exports as its file', async () => {
	await migrate(services.backend as never);
	for (const { name, edf } of page_templates) {
		const { document_id } = await create_mcp_page({ edf });
		expect(await export_page_template(document_id, name), name).toBe(
			readFileSync(`src/app/page_templates/${name}.edf`, 'utf8')
		);
	}
});

test('a page with uploaded media cannot become a template', async () => {
	await migrate(services.backend as never);
	const { document_id } = await create_mcp_page({
		edf: '<page id="photo"><body><figure><media><image src="0123456789abcdef0123456789abcdef.webp"/></media></figure></body></page>'
	});
	await expect(export_page_template(document_id, 'photo')).rejects.toThrow(/uploaded images/);
});
