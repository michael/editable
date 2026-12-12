import { backend } from '#app/services.js';
import { site } from '#app/server_site.js';
import { get_markdown_page_pathnames } from '#app/markdown/registry.js';

/** Whether this is a static build (`pnpm build:static`), which renders the routes exporting this. */
export const prerender = import.meta.env.MODE === 'static';

/** The page to show for unknown URLs, written to 404.html in each language as static hosts expect. */
export const NOT_FOUND_PAGE_ID = '404';

/** Every page, also by its earlier slugs, which redirect, so pages nothing links to are built too. */
async function page_ids() {
	const slugs = (await backend.list_slugs()).map((record) => record.slug);
	const markdown_slugs = get_markdown_page_pathnames().map((path) => path.slice(1));
	return [...slugs, ...markdown_slugs, NOT_FOUND_PAGE_ID];
}

export async function page_entries() {
	const language_homes = site.languages.slice(1);
	return [...(await page_ids()), ...language_homes].map((page_id) => ({ page_id }));
}

export async function translated_page_entries() {
	const ids = await page_ids();
	return site.languages
		.slice(1)
		.flatMap((language) => ids.map((page_id) => ({ language, page_id })));
}
