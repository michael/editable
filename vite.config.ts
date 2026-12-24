/// <reference types="vitest/config" />
import adapter from '@sveltejs/adapter-bun';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type Plugin } from 'vite';
import { resolve } from 'node:path';

// `SVEDIT_ROOT=../svedit bun run dev` uses the source of the Svedit checkout at that path, so changes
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

// Pages that only make sense with a server stay empty there, so the editor's code is not deployed.
const static_pages: Plugin = {
	name: 'static-pages',
	enforce: 'pre',
	load: (id) =>
		/\/src\/routes\/(login|new|oauth|design-system)\/.*\+page\.svelte$/.test(id) ? '' : undefined
};

export default defineConfig(({ mode }) => {
	const is_static = mode === 'static';

	return {
		resolve: { alias: { ...svedit_alias, ...(is_static && static_alias) } },
		plugins: [
			is_static && static_pages,
			tailwindcss(),
			sveltekit({
				adapter: adapter(
					is_static
						? { out: 'build-renderer' }
						: {
								precompress: true,
								// Uploads may stall longer than Bun's 10 seconds; 255 is its maximum.
								serverOptions: { idleTimeout: 255 }
							}
				),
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
