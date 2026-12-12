import { site } from '#app/server_site.js';
import { absolute_page_url } from '#app/seo.js';
import type { RequestHandler } from './$types';

export { prerender } from '#app/static_site.js';

export const GET: RequestHandler = () => {
	// robots.txt has no field for llms.txt, so a comment points agents to it.
	const links = site.origin
		? `Sitemap: ${absolute_page_url('/sitemap.xml', site)}\n# llms.txt: ${absolute_page_url('/llms.txt', site)}\n`
		: '';
	return new Response(`User-agent: *\nDisallow:\n${links}`, {
		headers: { 'Content-Type': 'text/plain; charset=utf-8' }
	});
};
