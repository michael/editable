import type { SqliteDatabase } from './sqlite_backend.js';

// A site's records as lines of JSON, to move them between SQLite files and hosts that have none,
// such as a Durable Object. Also imported by scripts/cloudflare-data.js, which runs without the
// app's aliases, so keep this file free of other imports.

/** Tables of the SQLite host, asset files, which move on their own, and files waiting to be published. */
const EXCLUDED = /^(sqlite_|_cf_|__miniflare_|asset_files$|asset_chunks$|staged_chunks$)/;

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

/** Every record: the tables, their rows, then what builds on them, such as indexes. */
export function dump_records(db: SqliteDatabase): string {
	const schema = schema_of(db);
	const tables = schema.filter(({ type }) => type === 'table');
	const lines: unknown[] = tables.map(({ sql }) => ({ sql }));
	for (const { name } of tables)
		for (const row of db.prepare(`SELECT * FROM ${quoted(name)}`).all()) lines.push({ name, row });
	for (const { type, sql } of schema) if (type !== 'table') lines.push({ sql });
	// Tells a whole dump from one that was cut off.
	lines.push({ end: true });
	return lines.map((line) => JSON.stringify(line)).join('\n');
}

/** Replace every record with a dump's. Run it in a transaction. */
export function load_records(db: SqliteDatabase, dump: string) {
	const lines = dump.split('\n');
	if (lines.at(-1) !== '{"end":true}') throw new Error('The records are incomplete.');
	db.exec('PRAGMA defer_foreign_keys = ON');
	// Last created first, since later tables may refer to earlier ones. Indexes go with their table.
	for (const { name } of schema_of(db)
		.filter(({ type }) => type === 'table')
		.reverse())
		db.exec(`DROP TABLE ${quoted(name)}`);
	for (const line of lines.slice(0, -1)) {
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
