import { afterEach, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { open_sqlite, sqlite_backend } from './sqlite_backend.js';
import { durable_object_backend, type DurableObjectStorage } from './durable_object_backend.js';
import { test_backend } from './backend_tests.js';
import { asset_files } from './asset_files.js';
import { mirror_delete } from '../s3.js';
import { apply_migrations } from '#app/migrations.js';
import type { Backend } from '../backend.js';

// The site's environment; these tests need none of it, so they run without a .env.
vi.mock('$app/env/private', () => ({
	ADMIN_PASSWORD: 'secret',
	NODE_ENV: 'test',
	ORIGIN: 'https://example.com',
	LANGUAGES: 'en'
}));

vi.mock('../s3.js', () => ({ mirror_file: vi.fn(), mirror_delete: vi.fn() }));

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function temp_dir() {
	const dir = mkdtempSync(join(tmpdir(), 'editable-backend-'));
	dirs.push(dir);
	return dir;
}

async function migrated(backend: Backend) {
	await apply_migrations(backend);
	return backend;
}

const sqlite = () => {
	const dir = temp_dir();
	return migrated(
		sqlite_backend({ db: open_sqlite(join(dir, 'db.sqlite3')), asset_dir: join(dir, 'assets') })
	);
};

test_backend('sqlite', sqlite);

/** A Durable Object's storage on node:sqlite, whose transactions nest like savepoints. */
function durable_object_storage(): DurableObjectStorage {
	const db = open_sqlite(join(temp_dir(), 'object.sqlite3'));
	return {
		sql: {
			exec(sql, ...params) {
				// Only statements without parameters may come several at once.
				if (!params.length && /;\s*\S/.test(sql)) db.exec(sql);
				const rows = /;\s*\S/.test(sql) ? [] : db.prepare(sql).all(...(params as string[]));
				return { toArray: () => rows };
			}
		},
		transactionSync(work) {
			db.exec('SAVEPOINT step');
			try {
				const result = work();
				db.exec('RELEASE step');
				return result;
			} catch (error) {
				db.exec('ROLLBACK TO step; RELEASE step');
				throw error;
			}
		},
		async transaction(work) {
			db.exec('BEGIN');
			try {
				const result = await work();
				db.exec('COMMIT');
				return result;
			} catch (error) {
				db.exec('ROLLBACK');
				throw error;
			}
		}
	};
}

const durable_object = () => {
	const storage = durable_object_storage();
	return migrated(durable_object_backend(() => storage));
};

test_backend('durable object', durable_object);

it('keeps assets larger than a chunk in a Durable Object, and reads ranges across chunks', async () => {
	const backend = await durable_object();
	const bytes = Uint8Array.from({ length: 2.5 * 1024 * 1024 }, (_, index) => index % 251);
	await backend.write_asset('a.mp4', new Response(bytes).body!);
	const read = async (range?: { start: number; end: number }) =>
		new Uint8Array(await new Response(await backend.read_asset('a.mp4', { range })).arrayBuffer());
	expect(Buffer.compare(await read(), bytes)).toBe(0);
	const range = { start: 1024 * 1024 - 5, end: 2 * 1024 * 1024 + 5 };
	expect(Buffer.compare(await read(range), bytes.slice(range.start, range.end + 1))).toBe(0);
});

it('leaves an asset as it was when a Durable Object upload is cut off', async () => {
	const backend = await durable_object();
	await backend.write_asset('a.webp', new TextEncoder().encode('original'));
	const cut_off = new ReadableStream<Uint8Array>({
		start: (controller) => controller.enqueue(new Uint8Array(2 * 1024 * 1024)),
		pull: (controller) => controller.error(new Error('cut off'))
	});
	await expect(backend.write_asset('a.webp', cut_off)).rejects.toThrow('cut off');
	expect(await new Response(await backend.read_asset('a.webp')).text()).toBe('original');
});

it('rolls a failed SQLite migration run back with everything it did', async () => {
	const backend = await sqlite();
	const { db } = backend.storage as { db: DatabaseSync };
	await expect(
		backend.migrate(async () => {
			db.exec('CREATE TABLE half_done (id TEXT)');
			throw new Error('no');
		})
	).rejects.toThrow('no');
	expect(
		db.prepare("SELECT name FROM sqlite_master WHERE name = 'half_done'").get()
	).toBeUndefined();
});

it('mirrors asset deletes to the bucket, variants included', async () => {
	vi.mocked(mirror_delete).mockClear();
	const assets = asset_files(join(temp_dir(), 'assets'));
	await assets.write_asset('a.webp', new TextEncoder().encode('original'));
	await assets.write_asset('a.webp', new TextEncoder().encode('small'), 'w640.webp');
	await assets.delete_asset('a.webp');
	expect(vi.mocked(mirror_delete).mock.calls.map(([key]) => key)).toEqual([
		'assets/a.webp',
		'assets/a/w640.webp'
	]);
});
