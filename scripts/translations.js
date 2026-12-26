import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { open_sqlite, sqlite_backend } from '../src/lib/server/backends/sqlite_backend.ts';
import { purge_language } from '../src/lib/server/purge_language.ts';

const [db_path, action, language, confirmation, ...extra] = process.argv.slice(2);
if (
	!db_path ||
	extra.length ||
	!(
		(action === 'list' && !language && !confirmation) ||
		(action === 'purge' && language && confirmation === '--yes')
	)
) {
	console.error('Usage: translations.js <db_path> list | <db_path> purge <language> --yes');
	process.exit(2);
}

if (action === 'list') {
	const db = new DatabaseSync(db_path, { readOnly: true, timeout: 5000 });
	console.log('Stored translations (includes disabled languages):');
	// A site from before translations has no such table.
	if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'translations'").get())
		for (const row of db
			.prepare(
				'SELECT language, count(*) AS documents FROM translations GROUP BY language ORDER BY language'
			)
			.all())
			console.log(`${row.language}: ${row.documents} document(s)`);
	db.close();
} else {
	const asset_dir = join(db_path, '..', 'assets');
	const backend = sqlite_backend({ db: open_sqlite(db_path), asset_dir });
	const count = await purge_language(backend, language);
	await backend.close();
	console.log(`OK: purged ${language} translations from ${count} document(s)`);
}
