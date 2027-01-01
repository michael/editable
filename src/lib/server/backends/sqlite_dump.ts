import type { SqliteDatabase } from './sqlite_backend.js';

// A site's records as lines of JSON, to move them between SQLite files and hosts that have none,
// such as a Durable Object. Also imported by scripts/cloudflare-data.js, which runs without the
// app's aliases, so keep this file free of other imports.

/** Tables of the SQLite host, asset files, which move on their own, and what waits to be published or transferred. */
const EXCLUDED =
	/^(sqlite_|_cf_|__miniflare_|asset_files$|asset_chunks$|staged_chunks$|transfer_chunks$)/;

/** The last line, which tells a whole dump from one that was cut off. */
const END = '{"end":true}';

type Schema = { type: string; name: string; sql: string };

/** What the site created, in order; indexes that SQLite made itself have no SQL. */
const schema_of = (db: SqliteDatabase) =>
	(
		db
			.prepare(
				'SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid'
			)
			.all() as (Schema & { tbl_name: string })[]
	).filter(({ tbl_name }) => !EXCLUDED.test(tbl_name));

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/**
 * Every record, as parts of one text: the tables, their rows, then what builds on them, such as
 * indexes. Reads row by row, since all of a large site would fill the memory.
 */
export function* dump_records(db: SqliteDatabase): Generator<string> {
	const schema = schema_of(db);
	const tables = schema.filter(({ type }) => type === 'table');
	const line = (value: unknown) => `${JSON.stringify(value)}\n`;
	for (const { sql } of tables) yield line({ sql });
	for (const { name } of tables)
		for (const row of db.prepare(`SELECT * FROM ${quoted(name)}`).iterate())
			yield line({ name, row });
	for (const { type, sql } of schema) if (type !== 'table') yield line({ sql });
	yield END;
}

/** The lines of a dump that arrives in parts; fails at the end of one that was cut off. */
function* lines_of(parts: Iterable<Uint8Array>): Generator<string> {
	const decoder = new TextDecoder();
	let rest = '';
	for (const part of parts) {
		const lines = (rest + decoder.decode(part, { stream: true })).split('\n');
		rest = lines.pop()!;
		yield* lines;
	}
	if (rest !== END) throw new Error('The records are incomplete.');
}

/** Replace every record with a dump's. Run it in a transaction, since a dump that was cut off fails at its end. */
export function load_records(db: SqliteDatabase, dump: Iterable<Uint8Array>) {
	db.exec('PRAGMA defer_foreign_keys = ON');
	// Last created first, since later tables may refer to earlier ones. Indexes go with their table.
	for (const { name } of schema_of(db)
		.filter(({ type }) => type === 'table')
		.reverse())
		db.exec(`DROP TABLE ${quoted(name)}`);
	for (const line of lines_of(dump)) {
		const { sql, name, row } = JSON.parse(line);
		if (sql) {
			db.exec(sql);
			continue;
		}
		const columns = Object.keys(row);
		db.prepare(
			`INSERT INTO ${quoted(name)} (${columns.map(quoted).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`
		).run(...(Object.values(row) as string[]));
	}
}
