import { error, json } from '@sveltejs/kit';
import { RENDER_STATIC } from '$app/env/private';
import { backend } from '#app/services.js';
import { site } from '#app/server_site.js';
import { language_href } from '#app/languages.js';
import { get_markdown_page_pathnames } from '#app/markdown/registry.js';

/** What scripts/render-static.js starts from; served only to that script. */
export const GET = async () => {
	if (!RENDER_STATIC) error(404);
	// Earlier slugs are included, since they redirect. /404 is the page for unknown URLs.
	const slugs = (await backend.list_slugs()).map((record) => `/${record.slug}`);
	const pages = ['/', ...slugs, ...get_markdown_page_pathnames(), '/404'];
	const languages = site.languages.length ? site.languages : [''];
	return json([
		...languages.flatMap((language) =>
			pages.map((path) => language_href(path, language, site.languages))
		),
		'/sitemap.xml',
		'/robots.txt',
		'/llms.txt'
	]);
};
