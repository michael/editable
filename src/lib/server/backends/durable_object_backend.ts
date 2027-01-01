import { createHash, randomUUID } from 'node:crypto';
import type { Backend } from '../backend.js';
import type { AssetFunctions } from './asset_files.js';
import { sqlite_records, type SqliteDatabase, type SqliteTransactions } from './sqlite_backend.js';

/** The part of a Durable Object's ctx.storage the backend uses. */
export type DurableObjectStorage = {
	sql: {
		exec(
			sql: string,
			...params: unknown[]
		): Iterable<Record<string, unknown>> & { toArray(): Record<string, unknown>[] };
	};
	transactionSync<T>(work: () => T): T;
	transaction<T>(work: () => Promise<T>): Promise<T>;
	getBookmarkForTime(time: Date): Promise<string>;
	onNextSessionRestoreBookmark(bookmark: string): Promise<string>;
};

/** Rows hold at most 8 MB; a read keeps one chunk in memory. */
export const CHUNK_BYTES = 1024 * 1024;

/**
 * The SQLite database of a Durable Object. The storage is asked for on every
 * use, since a restarted object gets a new one while modules live on.
 */
export function sqlite_on(get_storage: () => DurableObjectStorage): SqliteDatabase {
	const query = (sql: string, ...params: unknown[]) => get_storage().sql.exec(sql, ...params);
	return {
		exec: (sql) => void query(sql).toArray(),
		prepare: (sql) => ({
			get: (...params) => query(sql, ...params).toArray()[0],
			all: (...params) => query(sql, ...params).toArray(),
			iterate: (...params) => query(sql, ...params),
			run: (...params) => query(sql, ...params).toArray()
		})
	};
}

/**
 * Records and asset files in the SQLite database of a Cloudflare Durable
 * Object, with the SQLite backend's migrations.
 */
export function durable_object_backend(get_storage: () => DurableObjectStorage): Backend {
	const db = sqlite_on(get_storage);
	const transactions: SqliteTransactions = {
		atomically: (work) => get_storage().transactionSync(work),
		atomically_async: (work) => get_storage().transaction(work)
	};
	return {
		...sqlite_records({ db }, transactions),
		...sqlite_assets(db, transactions),
		close: async () => {}
	};
}

/**
 * Asset files as rows of chunks. An upload fills chunks under a new file_id
 * and becomes visible at its end, replacing what the asset had before.
 */
function sqlite_assets(db: SqliteDatabase, { atomically }: SqliteTransactions): AssetFunctions {
	// variant is '' for the original.
	db.exec(`
		CREATE TABLE IF NOT EXISTS asset_files (
			asset_id TEXT NOT NULL,
			variant TEXT NOT NULL,
			file_id TEXT NOT NULL,
			size INTEGER NOT NULL,
			last_used INTEGER NOT NULL,
			PRIMARY KEY (asset_id, variant)
		);
		CREATE TABLE IF NOT EXISTS asset_chunks (
			file_id TEXT NOT NULL,
			position INTEGER NOT NULL,
			data BLOB NOT NULL,
			PRIMARY KEY (file_id, position)
		);
		-- Left by uploads that were cut off
		DELETE FROM asset_chunks WHERE file_id NOT IN (SELECT file_id FROM asset_files);
	`);
	const run = (sql: string, ...params: (string | number | Uint8Array)[]) =>
		db.prepare(sql).run(...params);
	const file_of = (asset_id: string, variant = '') =>
		db
			.prepare('SELECT file_id, size FROM asset_files WHERE asset_id = ? AND variant = ?')
			.get(asset_id, variant) as { file_id: string; size: number } | undefined;

	return {
		async write_asset(asset_id, data, variant = '') {
			const file_id = randomUUID();
			const hash = createHash('sha256');
			const chunk = new Uint8Array(CHUNK_BYTES);
			let filled = 0;
			let position = 0;
			let size = 0;
			const flush = () => {
				run(
					'INSERT INTO asset_chunks (file_id, position, data) VALUES (?, ?, ?)',
					file_id,
					position++,
					chunk.slice(0, filled)
				);
				filled = 0;
			};
			try {
				const source = data instanceof Uint8Array ? new Response(data as BodyInit).body! : data;
				const reader = source.getReader();
				for (let read = await reader.read(); !read.done; read = await reader.read()) {
					hash.update(read.value);
					size += read.value.length;
					for (let offset = 0; offset < read.value.length;) {
						const part = read.value.subarray(offset, offset + CHUNK_BYTES - filled);
						chunk.set(part, filled);
						filled += part.length;
						offset += part.length;
						if (filled === CHUNK_BYTES) flush();
					}
				}
				if (filled) flush();
				atomically(() => {
					const replaced = file_of(asset_id, variant);
					if (replaced) run('DELETE FROM asset_chunks WHERE file_id = ?', replaced.file_id);
					run(
						'INSERT OR REPLACE INTO asset_files (asset_id, variant, file_id, size, last_used) VALUES (?, ?, ?, ?, ?)',
						asset_id,
						variant,
						file_id,
						size,
						Date.now()
					);
				});
			} catch (error) {
				run('DELETE FROM asset_chunks WHERE file_id = ?', file_id);
				throw error;
			}
			return { bytes_written: size, sha256: hash.digest('hex') };
		},
		async read_asset(asset_id, { variant, range } = {}) {
			const file = file_of(asset_id, variant);
			if (!file) return null;
			let offset = range?.start ?? 0;
			const end = Math.min((range?.end ?? Infinity) + 1, file.size);
			return new ReadableStream<Uint8Array>({
				pull(controller) {
					if (offset >= end) return controller.close();
					const row = db
						.prepare('SELECT data FROM asset_chunks WHERE file_id = ? AND position = ?')
						.get(file.file_id, Math.floor(offset / CHUNK_BYTES)) as { data: ArrayBuffer };
					if (!row) throw new Error(`${asset_id} was deleted while it was read.`);
					const start = offset % CHUNK_BYTES;
					const part = new Uint8Array(row.data).subarray(start, start + end - offset);
					controller.enqueue(part);
					offset += part.length;
				}
			});
		},
		asset_size: async (asset_id, variant) => file_of(asset_id, variant)?.size ?? null,
		async delete_asset(asset_id, variant) {
			// Without a variant, the original and all its variants
			const where = `asset_id = ?${variant ? ' AND variant = ?' : ''}`;
			const params = variant ? [asset_id, variant] : [asset_id];
			atomically(() => {
				run(
					`DELETE FROM asset_chunks WHERE file_id IN (SELECT file_id FROM asset_files WHERE ${where})`,
					...params
				);
				run(`DELETE FROM asset_files WHERE ${where}`, ...params);
			});
		},
		async touch_asset(asset_id) {
			run(
				"UPDATE asset_files SET last_used = ? WHERE asset_id = ? AND variant = ''",
				Date.now(),
				asset_id
			);
		},
		list_assets: async () =>
			db.prepare("SELECT asset_id, last_used FROM asset_files WHERE variant = ''").all() as {
				asset_id: string;
				last_used: number;
			}[]
	};
}
