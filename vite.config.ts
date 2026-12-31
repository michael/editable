/// <reference types="vitest/config" />
import adapter from '@sveltejs/adapter-node';
import cloudflare_adapter from './scripts/cloudflare-adapter.js';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';
import vibegarden from 'vibegarden/vite';

// `SVEDIT_ROOT=../svedit pnpm dev` uses the source of the Svedit checkout at that path, so changes
// there show up live. Otherwise Svedit comes from npm.
const svedit_root = process.env.SVEDIT_ROOT;
const svedit_alias = svedit_root
	? {
			svedit: resolve(svedit_root, 'packages/svelte/src/lib/index.ts'),
			'@svedit/core': resolve(svedit_root, 'packages/core/src/lib/index.ts')
		}
	: {};

// The static mode builds a second server, which scripts/render-static.js renders the published site
// with. Everything is the same but the app around the page, which only shows it, so the toolbar,
// dialogs, and commands never reach the browser.
const static_alias = {
	'#app/components/App.svelte': resolve('src/app/components/StaticApp.svelte')
};

// The cloudflare mode builds a Worker, which keeps the site in a Durable Object instead of DATA_DIR.
const cloudflare_alias = {
	'#app/server_backend.js': resolve('src/app/server_backend.cloudflare.ts'),
	'./server_backend.js': resolve('src/app/server_backend.cloudflare.ts')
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
	const is_cloudflare = mode === 'cloudflare';

	return {
		resolve: {
			alias: {
				...svedit_alias,
				...(is_static && static_alias),
				...(is_cloudflare && cloudflare_alias)
			}
		},
		plugins: [
			is_static && static_pages,
			vibegarden(),
			tailwindcss(),
			sveltekit({
				adapter: is_cloudflare
					? cloudflare_adapter()
					: adapter(is_static ? { out: 'build-renderer', precompress: false } : {}),
				// Published scripts load from absolute paths, since 404.html is served at any depth.
				paths: { relative: !is_static },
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
