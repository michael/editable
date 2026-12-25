import type { Backend } from '../backend.js';
import { sqlite_on, type DurableObjectStorage } from './durable_object_backend.js';
import { dump_records, load_records } from './sqlite_dump.js';

/**
 * What `pnpm data:push` and `data:pull` talk to, under /_data. The Worker lets
 * only requests with its DATA_TOKEN through, and has none otherwise.
 *
 * - GET and PUT /_data/records: every record, see sqlite_dump.ts
 * - GET /_data/assets: the asset files, as [asset_id, variant] pairs
 * - GET and PUT /_data/assets/<asset_id>[/<variant>]: one of them
 */
export function durable_object_transfer(
	get_storage: () => DurableObjectStorage,
	backend: Backend,
	migrate: () => Promise<void>
) {
	const db = sqlite_on(get_storage);

	return async (request: Request): Promise<Response> => {
		const [, , kind, asset_id, variant] = new URL(request.url).pathname.split('/');
		const route = `${request.method} ${kind}${asset_id ? '/id' : ''}`;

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
		if (route === 'GET assets')
			return Response.json(
				db
					.prepare('SELECT asset_id, variant FROM asset_files ORDER BY asset_id, variant')
					.all()
					.map((file) => Object.values(file as object))
			);
		if (route === 'GET assets/id') {
			const file = await backend.read_asset(asset_id, { variant });
			return new Response(file, { status: file ? 200 : 404 });
		}
		if (route === 'PUT assets/id' && request.body)
			return Response.json(await backend.write_asset(asset_id, request.body, variant));
		return new Response('Not found', { status: 404 });
	};
}
