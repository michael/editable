import type { Backend } from '../backend.js';
import { purge_language } from '../purge_language.js';
import { CHUNK_BYTES, sqlite_on, type DurableObjectStorage } from './durable_object_backend.js';
import type { SqliteDatabase } from './sqlite_backend.js';
import { dump_records, load_records } from './sqlite_dump.js';

/** Where records wait on their way in or out, since all of a large site would fill the memory. */
function staged_records(db: SqliteDatabase) {
	const drop = () => db.exec('DROP TABLE IF EXISTS transfer_chunks');
	drop();
	db.exec('CREATE TABLE transfer_chunks (position INTEGER PRIMARY KEY, data BLOB NOT NULL)');
	let waiting: Uint8Array[] = [];
	let size = 0;
	let count = 0;

	/** Store what waits, in chunks, since each row counts towards Cloudflare's daily limit. */
	function flush() {
		const bytes = Buffer.concat(waiting);
		for (let start = 0; start < bytes.length; start += CHUNK_BYTES)
			db.prepare('INSERT INTO transfer_chunks (position, data) VALUES (?, ?)').run(
				count++,
				new Uint8Array(bytes.subarray(start, start + CHUNK_BYTES))
			);
		waiting = [];
		size = 0;
	}
	return {
		add(bytes: Uint8Array) {
			waiting.push(bytes);
			size += bytes.length;
			if (size >= CHUNK_BYTES) flush();
		},
		flush,
		drop,
		*read() {
			for (let position = 0; position < count; position++) {
				const row = db
					.prepare('SELECT data FROM transfer_chunks WHERE position = ?')
					.get(position) as { data: ArrayBuffer | Uint8Array };
				yield new Uint8Array(row.data);
			}
		}
	};
}

/**
 * What `pnpm data:push` and `data:pull` talk to, under /_data. The Worker lets
 * only requests with its DATA_TOKEN through, and has none otherwise.
 *
 * - GET and PUT /_data/records: every record, see sqlite_dump.ts
 * - GET /_data/assets: the asset files, as [asset_id, variant] pairs
 * - GET and PUT /_data/assets/<asset_id>[/<variant>]: one of them
 * - PUT /_data/history: go to a time of the last 30 days or a bookmark, uploads included, once
 *   the object restarts, which the Worker does on PUT /_data/restart. Answered with the bookmark
 *   that undoes it, since times are only approximate
 * - DELETE /_data/translations/<language>: all of them, answered with the number of documents
 */
export function durable_object_transfer(
	get_storage: () => DurableObjectStorage,
	backend: Backend,
	migrate: () => Promise<void>
) {
	const db = sqlite_on(get_storage);

	/** exclusively runs work while the site answers no other request. */
	return async (
		request: Request,
		exclusively: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()
	): Promise<Response> => {
		const [, , kind, id, variant] = new URL(request.url).pathname.split('/');
		const route = `${request.method} ${kind}${id ? '/id' : ''}`;

		if (route === 'GET records') {
			const staged = staged_records(db);
			const encoder = new TextEncoder();
			// Read at once, so that no edit comes in between.
			for (const part of dump_records(db)) staged.add(encoder.encode(part));
			staged.flush();
			const chunks = staged.read();
			const body = new ReadableStream({
				pull(controller) {
					const { value, done } = chunks.next();
					if (!done) return controller.enqueue(value);
					staged.drop();
					controller.close();
				},
				cancel: staged.drop
			});
			return new Response(body);
		}
		if (route === 'PUT records' && request.body) {
			const staged = staged_records(db);
			const reader = request.body.getReader();
			for (let read = await reader.read(); !read.done; read = await reader.read())
				staged.add(read.value);
			staged.flush();
			// Migrated in the same transaction, since the pushed site may come from older code:
			// either the site is replaced and ready, or it stays as it was.
			try {
				await exclusively(() =>
					get_storage().transaction(async () => {
						load_records(db, staged.read());
						await migrate();
					})
				);
			} finally {
				staged.drop();
			}
			return new Response('ok');
		}
		if (route === 'PUT history') {
			const storage = get_storage();
			let bookmark = await request.text();
			if (!/^[0-9a-f]{8}(-[0-9a-f]+){3}$/.test(bookmark)) {
				const time = new Date(bookmark);
				if (!(time.getTime() < Date.now()))
					throw new Error('Choose a time in the past, such as 2026-07-10T15:00:00Z.');
				bookmark = await storage.getBookmarkForTime(time);
			}
			return new Response(await storage.onNextSessionRestoreBookmark(bookmark));
		}
		if (route === 'GET assets')
			return Response.json(
				db
					.prepare('SELECT asset_id, variant FROM asset_files ORDER BY asset_id, variant')
					.all()
					.map((file) => Object.values(file as object))
			);
		if (route === 'GET assets/id') {
			const file = await backend.read_asset(id, { variant });
			return new Response(file, { status: file ? 200 : 404 });
		}
		if (route === 'PUT assets/id' && request.body)
			return Response.json(await backend.write_asset(id, request.body, variant));
		if (route === 'DELETE translations/id') return Response.json(await purge_language(backend, id));
		return new Response('Not found', { status: 404 });
	};
}
