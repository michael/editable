import { expect, test } from 'vitest';
import { validate_document } from 'svedit';
import { document_schema } from './document_schema.js';
import {
	default_banner_document,
	default_footer_document,
	default_nav_document,
	default_pages
} from './default_site.js';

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
