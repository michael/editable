import {
	default_banner_document,
	default_nav_document,
	default_footer_document,
	default_pages
} from '#app/default_site.js';
import { document_refs_of } from '#app/server_documents.js';
import { asset_refs_of } from '#app/server_asset_refs.js';
import type { DocumentSave } from '#lib/server/backend.js';

/** The default site, as one save for an empty backend: its documents, slugs, and home page. */
export default function initial_site(): DocumentSave {
	const now = new Date().toISOString();
	const documents = [
		['banner', default_banner_document],
		['nav', default_nav_document],
		['footer', default_footer_document],
		...default_pages.map(({ document }) => ['page', document] as const)
	] as const;
	const slugs = default_pages.flatMap(({ slug, document }) =>
		slug ? [{ slug, document_id: document.document_id, is_active: true, created_at: now }] : []
	);
	const targets = new Map(slugs.map((record) => [record.slug, record.document_id]));
	return {
		expect: {
			documents: Object.fromEntries(documents.map(([, document]) => [document.document_id, null]))
		},
		documents: documents.map(([type, document]) => ({
			document_id: document.document_id,
			type,
			data: structuredClone(document),
			created_at: now,
			updated_at: now
		})),
		document_refs: documents.map(([, document]) => document_refs_of(document, targets)),
		asset_refs: documents.map(([, document]) => asset_refs_of(document, [])),
		slugs,
		settings: [{ key: 'home_page_id', value: default_pages[0].document.document_id }]
	};
}
