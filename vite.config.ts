/// <reference types="vitest/config" />
import node_adapter from '@sveltejs/adapter-node';
import static_adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { resolve } from 'node:path';

// `SVEDIT_ROOT=../svedit pnpm dev` uses the source of the Svedit checkout at that path, so changes
// there show up live. Otherwise Svedit comes from npm.
const svedit_root = process.env.SVEDIT_ROOT;
const svedit_alias = svedit_root
	? {
			svedit: resolve(svedit_root, 'packages/svelte/src/lib/index.ts'),
			'@svedit/core': resolve(svedit_root, 'packages/core/src/lib/index.ts')
		}
	: {};

// `pnpm build:static` renders the site to plain files. Everything is the same but the app around the
// page, which only shows it, so the toolbar, dialogs, and commands never reach the browser.
const static_alias = {
	'#app/components/App.svelte': resolve('src/app/components/StaticApp.svelte')
};

// Pages that only make sense with a server stay empty there, so the editor's code is not deployed.
const static_pages: Plugin = {
	name: 'static-pages',
	enforce: 'pre',
	load: (id) =>
		/\/src\/routes\/(login|new|oauth|design-system)\/.*\+page\.svelte$/.test(id) ? '' : undefined
};

export default defineConfig(({ mode }) => {
	const is_static = mode === 'static';
	// SvelteKit reads this file again to prerender, in the mode named here.
	if (is_static) process.env.MODE = mode;
	const { ORIGIN, LANGUAGES } = loadEnv(mode, process.cwd(), '');
	if (is_static && !(ORIGIN && LANGUAGES))
		throw new Error('A static build needs ORIGIN and LANGUAGES, in .env or the environment.');

	return {
		resolve: { alias: { ...svedit_alias, ...(is_static && static_alias) } },
		plugins: [
			is_static && static_pages,
			tailwindcss(),
			sveltekit({
				// Not strict, since signing in, the API, and other routes needing a server are left out.
				adapter: is_static
					? static_adapter({ pages: 'build-static', strict: false })
					: node_adapter(),
				// In static builds, the origin tells absolute URLs of the site, such as social images, from
				// others, and scripts load from absolute paths, since 404.html is served at any depth.
				paths: is_static
					? { origin: new URL(ORIGIN).origin as `https://${string}`, relative: false }
					: {},
				prerender: {
					// Content may hold broken links, and a site may have no translations or media. Anything
					// else that fails to render stops the build.
					handleHttpError: ({ status, referrer, message }) => {
						if (status !== 404 || !referrer) throw new Error(message);
						console.warn(message);
					},
					handleMissingId: 'warn',
					handleUnseenRoutes: 'ignore'
				},
				// OAuth clients post token requests as forms without an Origin header,
				// which SvelteKit's origin check would reject. The admin cookie is
				// SameSite=Lax, so cross-site form posts cannot carry it anyway.
				csrf: { trustedOrigins: ['*'] },
				experimental: {
					remoteFunctions: true
				},
				compilerOptions: {
					experimental: {
						async: true
					}
				}
			})
		],
		optimizeDeps: {
			exclude: ['@jsquash/webp']
		},
		worker: {
			format: 'es'
		},
		test: {
			include: ['src/**/*.test.ts']
		}
	};
});
