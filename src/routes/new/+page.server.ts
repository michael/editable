import { error, redirect } from '@sveltejs/kit';
import { site } from '#app/server_site.js';
import { resolve_href, resolve_hrefs } from '#app/document_links.js';
import {
	get_doc_from_db,
	get_document_versions,
	get_shared_documents,
	resolve_page
} from '#app/server_documents.js';
import { extract_page_metadata } from '#app/page_metadata.js';
import { page_template_document } from '#app/page_templates.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	if (!locals.is_editor) {
		redirect(303, resolve_href('/', site));
	}

	const shared_documents = await get_shared_documents();

	// `?from=<slug>` starts the new page as a copy of an existing one: its own nodes only, since
	// the new page references the current shared documents instead of copying them.
	const from_slug = url.searchParams.get('from');
	const source = from_slug ? await resolve_page(from_slug) : null;
	if (from_slug && !source) error(404, `Page not found for slug: ${from_slug}`);
	const copy = source ? await get_doc_from_db(source.document_id) : null;

	// `?template=<name>` starts it from a template in src/app/page_templates instead.
	const template_name = url.searchParams.get('template');
	const template = template_name ? page_template_document(template_name) : null;
	if (template_name && !template) error(404, `Page template not found: ${template_name}`);

	const start = copy ?? template;
	const source_document = start ? resolve_hrefs(start, site) : null;

	// The shared documents' versions, so a save writes them only when the editor changed them.
	const versions = Object.assign(
		{},
		...(await Promise.all(
			Object.values(shared_documents).map((document) => get_document_versions(document.document_id))
		))
	);

	return {
		shared_documents,
		versions,
		source_document,
		// The copy starts with its original's title, so its tab can say it is a copy.
		copy_of: copy ? extract_page_metadata(copy).title || null : null
	};
};
