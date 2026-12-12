import { site, request_language } from '#app/server_site.js';
import { LICENSE_KEY } from '$app/env/private';
import { get_shared_site_documents } from '#app/page_loaders.js';
import { extract_site_metadata } from '#app/page_metadata.js';
import { page_shell } from '#app/page_shell.js';
import { STATIC_BUILD } from '#app/config.js';
import type { LayoutServerLoad } from './$types';

// Static builds serve pages at /about/ and their Markdown at /about.md, which are the same route.
export const trailingSlash = STATIC_BUILD ? 'ignore' : 'never';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	const language = request_language(url);

	const shared_documents = await get_shared_site_documents(language);

	return {
		languages: site.languages,
		language,
		user: locals.user,
		is_editor: locals.is_editor,
		// Commercial websites need a license; editors are reminded while no key is set.
		license_hint: locals.is_editor && !LICENSE_KEY,
		origin: site.origin,
		site_base: site.base,
		favicon: extract_site_metadata(shared_documents.nav_document).favicon,
		// The site's banner, nav, and footer, for pages whose body is a route's own (see PageShell).
		page_shell: page_shell(shared_documents)
	};
};
