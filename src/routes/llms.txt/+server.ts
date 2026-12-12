import { site } from '#app/server_site.js';
import { resolve_href } from '#app/document_links.js';
import { get_llms_pages } from '#app/page_browser_data.js';
import { get_doc_from_db, get_home_page_id_from_db } from '#app/server_documents.js';
import { extract_page_metadata } from '#app/page_metadata.js';
import { absolute_page_url, markdown_path } from '#app/seo.js';
import type { RequestHandler } from './$types';

export { prerender } from '#app/static_site.js';

/** An overview of the site for LLMs (llmstxt.org), linking each page's Markdown version. */
export const GET: RequestHandler = async () => {
	const home_page_id = await get_home_page_id_from_db();
	const home = extract_page_metadata(home_page_id ? await get_doc_from_db(home_page_id) : null);
	const url = (path: string) =>
		site.origin ? absolute_page_url(path, site) : resolve_href(path, site);
	const links = (await get_llms_pages()).map(
		({ title, description, path }) =>
			`- [${title}](${url(markdown_path(path, site.languages))})${description ? `: ${description.replace(/\s+/g, ' ')}` : ''}`
	);
	const summary = home.description ? `> ${home.description}\n\n` : '';
	const body = `# ${home.title || 'Website'}\n\n${summary}## Pages\n\n${links.join('\n')}\n`;
	return new Response(body, {
		headers: {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'public, max-age=3600'
		}
	});
};
