import { expect, it, vi } from 'vitest';

vi.mock('$app/env', () => ({ dev: false, building: false }));
vi.mock('$app/env/private', () => ({
	ORIGIN: 'https://example.com',
	PUBLISH_ORIGIN: '',
	LANGUAGES: 'en'
}));
vi.mock('$app/server', () => ({ getRequestEvent: () => ({ locals: {} }) }));
vi.mock('#app/services.js', () => ({}));
vi.mock('#app/server_auth.js', () => ({ sign_in_state: async () => ({}) }));
vi.mock('#app/page_loaders.js', () => ({}));
vi.mock('#app/server_publish.js', () => ({}));
vi.mock('#app/markdown/shadowed.js', () => ({}));
vi.mock('#app/server_language_slugs.js', () => ({}));

import { handle } from './hooks.server.js';

/** Where a request to this host is redirected, or null when it is answered. */
async function redirect_of(host: string | null, method = 'GET') {
	// The Node server builds the URL from ORIGIN, whatever host was requested.
	const url = new URL('https://example.com/about?a=1');
	const headers = new Headers(host === null ? {} : { host });
	const event = { url, request: { method, headers }, locals: {}, route: { id: '/other' } };
	try {
		await handle({ event, resolve: async () => new Response() } as never);
		return null;
	} catch (err) {
		return err;
	}
}

it.each(['www.example.com', 'my-site.fly.dev', 'example.com:8443'])(
	'redirects %s to the same page at ORIGIN',
	async (host) => {
		expect(await redirect_of(host)).toMatchObject({
			status: 301,
			location: 'https://example.com/about?a=1'
		});
	}
);

it.each(['example.com', 'EXAMPLE.com:443', 'localhost:3000', '127.0.0.1:3000', '[::1]:3000', null])(
	'answers %s directly',
	async (host) => {
		expect(await redirect_of(host)).toBeNull();
	}
);

it('redirects navigations only', async () => {
	expect(await redirect_of('www.example.com', 'POST')).toBeNull();
});
