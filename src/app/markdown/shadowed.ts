// Detection of database pages whose slug is occupied by a markdown page.

import { backend } from '#app/services.js';
import { is_reserved_markdown_slug } from './registry.js';

type ShadowedPage = {
	slug: string;
	document_id: string;
};

/** Pages that exist in the database but whose URL a markdown page serves. */
async function find_shadowed_pages(): Promise<ShadowedPage[]> {
	return (await backend.list_slugs()).filter(
		(record) => record.is_active && is_reserved_markdown_slug(record.slug)
	);
}

/** Log a startup warning for each shadowed page. */
export async function warn_about_shadowed_pages() {
	for (const page of await find_shadowed_pages()) {
		console.warn(
			`Page "/${page.slug}" (${page.document_id}) is shadowed by a markdown page and is ` +
				`unreachable. Change its Page URL, or remove the /${page.slug} entry from MARKDOWN_SOURCES.`
		);
	}
}
