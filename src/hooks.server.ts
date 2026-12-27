import { isHttpError, isRedirect, redirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { default_site, site, request_language, type Site } from '#app/server_site.js';
import { normalize_href, resolve_href } from '#app/document_links.js';
import { ORIGIN, PUBLISH_ORIGIN } from '$app/env/private';
import { dev } from '$app/env';
import { get_default_backend } from '#app/services.js';
import { warn_about_shadowed_pages } from '#app/markdown/shadowed.js';
import { warn_about_language_slug_collisions } from '#app/server_language_slugs.js';
import { sign_in_state } from '#app/server_auth.js';
import { load_home, load_page } from '#app/page_loaders.js';
import { page_markdown, prefers_markdown } from '#app/page_markdown.js';
import { absolute_page_url } from '#app/seo.js';
import { live_site_redirect, parse_publish_origin } from '#app/server_publish.js';

// Health checks and internal calls address the server directly.
const internal_hostnames = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

// A malformed origin disables the redirect.
if (ORIGIN && !URL.parse(ORIGIN))
	console.error(`Invalid ORIGIN, canonical host redirect disabled: ${ORIGIN}`);
if (PUBLISH_ORIGIN && !parse_publish_origin())
	console.error(
		`Publishing disabled: PUBLISH_ORIGIN must be a URL on another host than ORIGIN, such as https://example.com, not ${PUBLISH_ORIGIN}`
	);

/**
 * Redirect target when the request host is not the site's origin. Reads the Host header, since the
 * Node server builds event.url from ORIGIN.
 */
function get_canonical_redirect(
	{ url, request }: RequestEvent,
	canonical_origin: URL,
	site: Site
): string | null {
	if (dev) return null;
	const requested = URL.parse(`${url.protocol}//${request.headers.get('host') ?? url.host}`);
	if (!requested || internal_hostnames.has(requested.hostname)) return null;
	if (requested.origin === canonical_origin.origin) return null;

	const target = new URL(url);
	target.protocol = canonical_origin.protocol;
	target.host = canonical_origin.host;
	target.pathname = resolve_href(url.pathname, site);
	return target.href;
}

// Routes that render a page, each also served as Markdown.
const page_routes = new Set(['/', '/[page_id]', '/[language]/[page_id]']);

// What tells search engines and agents about the pages.
const index_routes = new Set(['/sitemap.xml', '/robots.txt', '/llms.txt']);

/** A page as Markdown, at its .md URL or for a request preferring Markdown, as loaded for its HTML. */
async function markdown_response(event: RequestEvent): Promise<Response | null> {
	const { page_id } = event.params;
	const is_md_url = !!page_id?.endsWith('.md');
	if (!is_md_url && !prefers_markdown(event.request.headers.get('accept'))) return null;
	const slug = is_md_url ? page_id!.slice(0, -3) : page_id;
	let page;
	try {
		page = await (slug === undefined || (is_md_url && slug === 'index')
			? load_home(event)
			: load_page({ url: event.url, params: { ...event.params, page_id: slug } }));
	} catch (err) {
		// A renamed page's .md URL redirects to the .md URL of its new slug.
		if (is_md_url && isRedirect(err)) {
			const target = new URL(err.location, event.url);
			redirect(err.status, `${target.pathname}.md${target.search}`);
		}
		// Errors answer in Markdown too, titled as on the error page.
		if (isHttpError(err)) {
			const title = err.status === 404 ? 'Page not found' : 'Something went wrong';
			return markdown(`# ${title}\n`, err.status);
		}
		throw err;
	}
	const path = page.canonical_path ?? (page.slug ? `/${page.slug}` : '/');
	const page_url = site.origin ? absolute_page_url(path, site) : null;
	return markdown(page_markdown(page.document, { site, page_url }));
}

function markdown(body: string, status = 200) {
	return new Response(body, {
		status,
		headers: { 'Content-Type': 'text/markdown; charset=utf-8', Vary: 'Accept' }
	});
}

export const init: ServerInit = async () => {
	await get_default_backend();
	await warn_about_shadowed_pages();
	await warn_about_language_slug_collisions();
};

export const handle: Handle = async ({ event, resolve }) => {
	const static_origin = event.platform?.static_origin;
	if (static_origin) event.locals.site = { ...default_site, origin: static_origin };

	// Navigations only. The target counts as external, so the site's origin is
	// allowlisted — not `external: true`, which would permit redirecting anywhere.
	const canonical_origin = URL.parse(site.origin);
	if (canonical_origin && (event.request.method === 'GET' || event.request.method === 'HEAD')) {
		const canonical_url = get_canonical_redirect(event, canonical_origin, site);
		if (canonical_url) redirect(301, canonical_url, { external: [canonical_origin.origin] });
	}

	Object.assign(event.locals, await sign_in_state(event));

	const route_id = event.route.id ?? '';
	const is_page = page_routes.has(route_id);
	const is_read = event.request.method === 'GET' || event.request.method === 'HEAD';
	if (is_read && (is_page || index_routes.has(route_id)) && !dev && !event.locals.user) {
		const live_url = await live_site_redirect(event.url);
		// Temporary, since the same URL shows the page after signing in.
		if (live_url) redirect(302, live_url, { external: [new URL(live_url).origin] });
	}
	if (is_read && is_page) {
		const markdown = await markdown_response(event);
		if (markdown) return markdown;
	}

	const language = request_language(event.url) || site.main_language;
	const response = await resolve(event, {
		transformPageChunk: ({ html }) => html.replace('%lang%', language)
	});
	// The OAuth consent page must not be embeddable, so a framed click cannot approve an app.
	if (normalize_href(event.url.pathname, site) === '/oauth/authorize')
		response.headers.set('X-Frame-Options', 'DENY');
	// Pages answer with Markdown for some Accept headers, so caches keep the two apart.
	if (is_page) response.headers.append('Vary', 'Accept');
	return response;
};
