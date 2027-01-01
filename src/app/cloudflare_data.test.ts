import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { execFile } from 'node:child_process';
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import type { Backend } from '#lib/server/backend.js';
import { durable_object_backend } from '#lib/server/backends/durable_object_backend.js';
import { durable_object_transfer } from '#lib/server/backends/durable_object_transfer.js';
import { fake_durable_object_storage } from '#lib/server/backends/fake_durable_object_storage.js';
import { migrate } from './migrations.js';

vi.mock('$app/env/private', () => ({
	ADMIN_PASSWORD: 'secret',
	NODE_ENV: 'test',
	ORIGIN: 'https://example.com',
	LANGUAGES: 'en'
}));

// Each command starts several processes, which takes a while on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const undo_bookmark = '0000007b-0000b26e-00001538-0c3e87bb37b3db5cc52eedb93cd3b96b';
const image = `${'a'.repeat(64)}.webp`;
const variant = join('a'.repeat(64), 'w320.webp');
let directory: string;
let backend: Backend;
let server: Server;
let tokens: Set<string>;
let history: string[];

/** Run a data command against the site; the site answers from this process, so this cannot block. */
const run = (...args: string[]) =>
	promisify(execFile)('bash', [resolve('scripts/data.sh'), ...args], {
		cwd: directory,
		env: {
			...process.env,
			DATA_DIR: join(directory, 'local'),
			DEPLOY_DRIVER: '',
			DEPLOY_HOST: `http://localhost:${(server.address() as AddressInfo).port}`,
			DEPLOY_NAME: 'my-site',
			DATA_TOKEN: '',
			PATH: `${join(directory, 'bin')}:${process.env.PATH}`
		}
	}).then(({ stdout }) => stdout);

const wrangler_calls = () => readFileSync(join(directory, 'wrangler.log'), 'utf8');

function database(path: string, work: (db: DatabaseSync) => void) {
	const db = new DatabaseSync(join(directory, path));
	work(db);
	db.close();
}
const local_database = (work: (db: DatabaseSync) => void) => database('local/db.sqlite3', work);
const site_database = (work: (db: DatabaseSync) => void) => database('object.sqlite3', work);

beforeEach(async () => {
	vi.spyOn(console, 'log').mockImplementation(() => {});
	directory = mkdtempSync(join(tmpdir(), 'cloudflare-data-'));
	mkdirSync(join(directory, 'bin'));
	// Stands in for `pnpm dlx wrangler@4 secret list|put|delete … --name <site>`; the token arrives on stdin.
	writeFileSync(
		join(directory, 'bin', 'pnpm'),
		`#!/bin/bash
name="\${@: -1}"
echo "$4 $name" >>'${directory}/wrangler.log'
case "$4" in
	list) [ "$name" = my-site ] || { echo "Worker \\"$name\\" not found." >&2; exit 1; } ;;
	put) cat >'${directory}/token' ;;
	delete) rm '${directory}/token' ;;
esac
`,
		{ mode: 0o755 }
	);
	const storage = fake_durable_object_storage(join(directory, 'object.sqlite3'));
	history = [];
	storage.onNextSessionRestoreBookmark = async (bookmark) => {
		history.push(bookmark);
		return undo_bookmark;
	};
	backend = durable_object_backend(() => storage);
	await migrate(backend);
	const transfer = durable_object_transfer(
		() => storage,
		backend,
		() => migrate(backend)
	);
	tokens = new Set();
	server = createServer(async (incoming, outgoing) => {
		const token = existsSync(join(directory, 'token'))
			? readFileSync(join(directory, 'token'), 'utf8')
			: '';
		if (token) tokens.add(token);
		const chunks: Buffer[] = [];
		for await (const chunk of incoming) chunks.push(chunk);
		if (token && incoming.url === '/_data/restart') {
			history.push('restart');
			return incoming.socket.destroy();
		}
		const has_body = incoming.method === 'PUT';
		const response =
			!token || incoming.headers.authorization !== `Bearer ${token}`
				? new Response(null, { status: 404 })
				: await transfer(
						new Request(`http://localhost${incoming.url}`, {
							method: incoming.method,
							body: has_body ? Buffer.concat(chunks) : undefined
						})
					).catch((error) => new Response(error.message, { status: 500 }));
		outgoing.writeHead(response.status).end(Buffer.from(await response.arrayBuffer()));
	});
	await new Promise<void>((listening) => server.listen(0, listening));
});

afterEach(() => {
	vi.restoreAllMocks();
	server.close();
	rmSync(directory, { recursive: true, force: true });
});

it('pulls a site from Cloudflare, pushes it back changed, and undoes the push', async () => {
	await backend.write_asset(image, new TextEncoder().encode('image'));
	await backend.write_asset(image, new TextEncoder().encode('small'), 'w320.webp');
	const documents = await backend.list_documents();
	await run('pull');
	const assets = join(directory, 'local', 'assets');
	expect(readFileSync(join(assets, image), 'utf8')).toBe('image');
	expect(readFileSync(join(assets, variant), 'utf8')).toBe('small');

	await backend.delete_asset(image);
	const data = { document_id: 'p', nodes: { i: { id: 'i', type: 'image', src: image } } };
	local_database((db) =>
		db
			.prepare('INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?)')
			.run('p', 'page', JSON.stringify(data), 'a', 'a', 'v')
	);
	await run('push', '--yes');
	expect((await backend.get_document('p'))?.data).toEqual(data);
	expect(await backend.list_documents()).toHaveLength(documents.length + 1);
	expect(await backend.asset_size(image)).toBe(5);
	expect(await backend.asset_size(image, 'w320.webp')).toBe(5);

	const [backup] = readdirSync(join(directory, 'data-backups')).filter((name) =>
		name.startsWith('my-site-')
	);
	await run('restore', backup, '--remote', '--yes');
	expect(await backend.list_documents()).toEqual(documents);
});

it('moves more records than fit into one chunk', async () => {
	const text = 'Grüße aus Österreich 🌙 '.repeat(100_000);
	site_database((db) => db.prepare("INSERT INTO site_settings VALUES ('long', ?)").run(text));
	await run('pull');
	local_database((db) =>
		expect(db.prepare("SELECT value FROM site_settings WHERE key = 'long'").get()).toEqual({
			value: text
		})
	);
	await run('push', '--yes');
	expect(await backend.get_setting('long')).toBe(text);
	site_database((db) =>
		expect(
			db.prepare("SELECT name FROM sqlite_master WHERE name = 'transfer_chunks'").all()
		).toEqual([])
	);
});

it('purges a language on the site and leaves the rest of it alone', async () => {
	const [{ document_id }] = await backend.list_documents();
	const node = { content: { nodes: { i: { type: 'image', src: image } } } };
	await backend.write_asset(image, new TextEncoder().encode('image'));
	site_database((db) => {
		const add = db.prepare(
			"INSERT INTO translations (document_id, language, value, updated_at) VALUES (?, ?, ?, 'now')"
		);
		add.run(document_id, 'de', '{}');
		add.run(document_id, 'es', JSON.stringify({ node }));
		db.prepare('INSERT INTO asset_refs VALUES (?, ?)').run(image, document_id);
		db.exec('UPDATE asset_files SET last_used = 0');
	});
	const documents = await backend.list_documents();
	expect(await run('purge-translations', 'es', '--remote', '--yes')).toContain(
		'OK: purged es translations from 1 document(s)'
	);
	expect((await backend.list_translations()).map(({ language }) => language)).toEqual(['de']);
	expect(await backend.list_documents()).toEqual(documents);
	// The image nobody uses anymore stays for the grace period.
	const [asset] = await backend.list_assets();
	expect(asset.last_used).toBeGreaterThan(0);
	expect((await backend.list_asset_refs()).flatMap(({ asset_ids }) => asset_ids)).not.toContain(
		image
	);
	expect(readdirSync(join(directory, 'data-backups'))).toHaveLength(1);
	await expect(run('purge-translations', 'ES', '--remote', '--yes')).rejects.toThrow('canonical');
});

it('goes back to a point in time, after a backup', async () => {
	const at = '2026-07-10T15:00:00Z';
	const output = await run('restore-cloud', '--at', at, '--yes');
	expect(history).toEqual(['2026-07-10T15:00:00.000Z', 'restart']);
	expect(output).toContain(`✓ Restored 'my-site' (as of ${at})`);
	expect(output).toContain(`pnpm data:restore-cloud --at ${undo_bookmark} -a my-site`);
	expect(readdirSync(join(directory, 'data-backups'))).toHaveLength(1);
	await run('restore-cloud', '--at', undo_bookmark, '--yes');
	expect(history.slice(2)).toEqual([undo_bookmark, 'restart']);

	await expect(run('restore-cloud', '--yes')).rejects.toThrow('Choose a time');
	for (const wrong of ['2999-01-01T00:00:00Z', 'yesterday'])
		await expect(run('restore-cloud', '--at', wrong, '--yes')).rejects.toThrow('in the past');
	expect(history).toHaveLength(4);
});

it('leaves the site as it was when a push is refused', async () => {
	const documents = await backend.list_documents();
	await run('pull');
	local_database((db) => {
		db.exec('DELETE FROM documents');
		db.exec("INSERT INTO _migrations VALUES ('29990101T000000000Z_custom_newer', 'now')");
	});
	await expect(run('push', '--yes')).rejects.toThrow('29990101T000000000Z_custom_newer');
	expect(await backend.list_documents()).toEqual(documents);
});

it('opens the site with a new token each time, and closes it again, also after a failure', async () => {
	await run('pull');
	rmSync(join(directory, 'local', 'db.sqlite3'));
	expect(await run('verify', '--remote')).toContain('→ Cloudflare: my-site\n');
	await expect(run('restore', 'missing', '--remote', '--yes')).rejects.toThrow('not found');
	expect(wrangler_calls()).toBe('list my-site\nput my-site\ndelete my-site\n'.repeat(3));
	expect(tokens.size).toBe(3);
	expect(existsSync(join(directory, 'token'))).toBe(false);
});

it('changes nothing when the named site does not exist', async () => {
	await expect(run('verify', '--remote', '-a', 'other')).rejects.toThrow('"other" not found');
	expect(wrangler_calls()).toBe('list other\n');
});
