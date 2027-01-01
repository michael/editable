// Renders the site to static files with the server from `pnpm build`. It needs no build tools, so
// it also runs in production.
//
//   node scripts/render-static.js [folder]   writes to a folder, build-static unless given
//   node scripts/render-static.js --s3       publishes to the bucket named by PUBLISH_BUCKET_NAME

import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync, readdirSync, rmSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { bucket_page_file, cache_control, each, publish_site } from './publish-site.js';

const to_s3 = process.argv[2] === '--s3';
const origin = new URL((to_s3 ? process.env.PUBLISH_ORIGIN : process.env.ORIGIN) ?? '').origin;
if (to_s3) {
	const { env } = process;
	if (env.PUBLISH_BUCKET_NAME === env.BUCKET_NAME)
		throw new Error('PUBLISH_BUCKET_NAME must not be the backup bucket, whose files are private.');
	// This process only knows the bucket of the published site, never the one for backups.
	delete env.EDITABLE_DEPLOYED;
	env.BUCKET_NAME = env.PUBLISH_BUCKET_NAME;
	env.AWS_ENDPOINT_URL_S3 = env.PUBLISH_ENDPOINT_URL_S3 ?? '';
	env.AWS_REGION = env.PUBLISH_REGION ?? '';
	env.AWS_ACCESS_KEY_ID = env.PUBLISH_ACCESS_KEY_ID;
	env.AWS_SECRET_ACCESS_KEY = env.PUBLISH_SECRET_ACCESS_KEY;
}

const build = resolve('build');
if (!existsSync(build)) throw new Error('Run `pnpm build` first.');
const { server, app_path, mime_types } = await import(
	pathToFileURL(join(build, 'adapter-node.js')).href
);
await server.init({
	env: process.env,
	read: (file) => Readable.toWeb(createReadStream(join(build, 'server', file)))
});

function* client_files() {
	const client = join(build, 'client');
	for (const entry of readdirSync(client, { recursive: true, withFileTypes: true })) {
		if (!entry.isFile()) continue;
		const path = join(entry.parentPath, entry.name);
		// Compressed copies are for the server; a CDN compresses by itself.
		if (/\.(br|gz)$/.test(path) && existsSync(path.slice(0, -3))) continue;
		const file = path.slice(client.length + 1);
		const type = mime_types[extname(file)] ?? 'application/octet-stream';
		yield { file, open: async () => ({ body: await readFile(path), type }) };
	}
}

// Rendered files wait on disk, since a large site would fill the memory.
const staging = await mkdtemp(join(tmpdir(), 'editable-publish-'));
process.on('exit', () => rmSync(staging, { recursive: true, force: true }));
process.on('SIGTERM', () => process.exit(1));
async function stage(body) {
	const path = join(staging, randomUUID());
	await writeFile(path, body);
	return path;
}

function folder_target(folder) {
	return {
		page_file: (path) => `${path || 'index'}.html`,
		find: async (prefix) =>
			(await readdir(folder).catch(() => [])).find((file) => file.startsWith(prefix)),
		read: (file) => readFile(join(folder, file), 'utf8'),
		stage,
		async put(file, path) {
			const target = join(folder, file);
			await mkdir(dirname(target), { recursive: true });
			await copyFile(path, target);
			await rm(path);
		},
		remove: (files) => each(files, (file) => rm(join(folder, file), { force: true }))
	};
}

async function s3_target() {
	const { delete_object, get_object, list_keys, put_file } =
		await import('../src/lib/server/s3.ts');
	return {
		page_file: bucket_page_file,
		find: async (prefix) => (await list_keys(prefix))[0],
		read: async (file) => String(await get_object(file)),
		stage,
		async put(file, path, type, immutable) {
			await put_file(file, path, {
				'Content-Type': type,
				'Cache-Control': cache_control(immutable)
			});
			await rm(path);
		},
		remove: (files) => each(files, delete_object)
	};
}

const steps = publish_site({
	respond: (request, options) =>
		server.respond(request, { ...options, getClientAddress: () => '127.0.0.1' }),
	origin,
	app_path,
	client_files: client_files(),
	target: to_s3 ? await s3_target() : folder_target(resolve(process.argv[2] ?? 'build-static')),
	grace_days: Number(process.env.ASSET_GRACE_PERIOD_DAYS || 7),
	// The Publish button started this process and shows it.
	on_progress: (progress) => process.send?.(progress)
});
while (!(await steps.next()).done);
process.exit(0);
