import { rmSync, writeFileSync } from 'node:fs';

/**
 * Writes the Worker that wrangler.jsonc deploys. SvelteKit's own Cloudflare
 * adapter does not support Durable Objects, which the site runs in.
 * @returns {import('@sveltejs/kit').Adapter}
 */
export default function () {
	const out = 'build-cloudflare';
	return {
		name: 'cloudflare-durable-object',
		adapt(builder) {
			rmSync(out, { recursive: true, force: true });
			builder.writeClient(`${out}/client`);
			builder.writePrerendered(`${out}/client`);
			builder.writeServer(`${out}/server`);
			builder.generateServerInstance(`${out}/server.js`, { serverDirectory: `${out}/server` });
			builder.copy('scripts/cloudflare-worker.js', `${out}/worker.js`);
			writeFileSync(
				`${out}/client/_headers`,
				`/${builder.getAppPath()}/immutable/*\n\tCache-Control: public, immutable, max-age=31536000\n`
			);
		}
	};
}
