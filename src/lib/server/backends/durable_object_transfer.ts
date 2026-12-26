import type { Backend } from '../backend.js';
import { purge_language } from '../purge_language.js';
import { sqlite_on, type DurableObjectStorage } from './durable_object_backend.js';
import { dump_records, load_records } from './sqlite_dump.js';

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

	return async (request: Request): Promise<Response> => {
		const [, , kind, id, variant] = new URL(request.url).pathname.split('/');
		const route = `${request.method} ${kind}${id ? '/id' : ''}`;

		if (route === 'GET records') return new Response(dump_records(db));
		if (route === 'PUT records') {
			const dump = await request.text();
			// Migrated in the same transaction, since the pushed site may come from older code:
			// either the site is replaced and ready, or it stays as it was.
			await get_storage().transaction(async () => {
				load_records(db, dump);
				await migrate();
			});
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
