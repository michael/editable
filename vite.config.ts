/// <reference types="vitest/config" />
import adapter from '@sveltejs/adapter-node';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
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

export default defineConfig({
	resolve: { alias: svedit_alias },
	plugins: [
		tailwindcss(),
		sveltekit({
			adapter: adapter(),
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
});
