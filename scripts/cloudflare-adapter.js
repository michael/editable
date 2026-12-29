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
			// Cloudflare reads these itself and does not serve them.
			const config_files = ['_headers', '_redirects', '.assetsignore'];
			const client_files = builder
				.writeClient(`${out}/client`)
				.filter((file) => !config_files.includes(file));
			builder.writePrerendered(`${out}/client`);
			builder.writeServer(`${out}/server`);
			builder.generateServerInstance(`${out}/server.js`, { serverDirectory: `${out}/server` });
			builder.copy('scripts/cloudflare-worker.js', `${out}/worker.js`);
			for (const file of ['publish-site.js', 'publish-plan.js'])
				builder.copy(`scripts/${file}`, `${out}/${file}`);
			writeFileSync(
				`${out}/client-files.js`,
				`export const app_path = ${JSON.stringify(builder.getAppPath())};\n` +
					`export const client_files = ${JSON.stringify(client_files)};\n`
			);
			writeFileSync(
				`${out}/client/_headers`,
				`/${builder.getAppPath()}/immutable/*\n\tCache-Control: public, immutable, max-age=31536000\n`
			);
		}
	};
}
