import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

/**
 * Open an existing database. Not read-only, even for scripts that only read: on macOS, Bun uses the
 * system's SQLite, which cannot open a WAL database read-only while nothing else has it open.
 * @param {string} path
 */
export function open_database(path) {
	return new DatabaseSync(`${pathToFileURL(path)}?mode=rw`);
}
