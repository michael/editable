import { error, json } from '@sveltejs/kit';
import { backend } from '#app/services.js';
import { site } from '#app/server_site.js';
import { language_href } from '#app/languages.js';
import { get_markdown_page_pathnames } from '#app/markdown/registry.js';
import { plan_rendering } from '#app/server_publish.js';

/**
 * The pages scripts/publish-site.js starts from; served only to that script. They are only the
 * edited ones when the publish with the given id is in place and allows it.
 */
export const GET = async ({ platform, url }) => {
	if (!platform?.static_origin) error(404);
	// Earlier slugs are included, since they redirect. /404 is the page for unknown URLs.
	const slugs = (await backend.list_slugs()).map((record) => `/${record.slug}`);
	const { id, paths } = await plan_rendering(url.searchParams.get('published'));
	const pages = paths ?? ['/', ...slugs, ...get_markdown_page_pathnames(), '/404'];
	const languages = site.languages.length ? site.languages : [''];
	return json({
		id,
		only_edited: !!paths,
		paths: languages.flatMap((language) =>
			pages.map((path) => language_href(path, language, site.languages))
		)
	});
};
