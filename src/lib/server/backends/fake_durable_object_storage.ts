import type { DurableObjectStorage } from './durable_object_backend.js';
import { open_sqlite } from './sqlite_backend.js';

/** For tests: a Durable Object's storage on node:sqlite, whose transactions nest. */
export function fake_durable_object_storage(path: string): DurableObjectStorage {
	const db = open_sqlite(path);
	const rollback = 'ROLLBACK TO step; RELEASE step';
	return {
		sql: {
			exec(sql, ...params) {
				// Several statements at once return no rows here.
				if (/;\s*\S/.test(sql)) {
					db.exec(sql);
					return { toArray: () => [] };
				}
				const rows = db.prepare(sql).all(...(params as string[]));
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
				db.exec(rollback);
				throw error;
			}
		},
		async transaction(work) {
			db.exec('SAVEPOINT step');
			try {
				const result = await work();
				db.exec('RELEASE step');
				return result;
			} catch (error) {
				db.exec(rollback);
				throw error;
			}
		},
		// It has no history.
		getBookmarkForTime: async (time) => time.toISOString(),
		onNextSessionRestoreBookmark: async (bookmark) => bookmark
	};
}
