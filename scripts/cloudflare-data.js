// The remote side of the data commands for a site on Cloudflare. A Durable Object has no files to
// copy, so this talks to its transfer endpoint (src/lib/server/backends/durable_object_transfer.ts)
// and keeps what a server would have on disk in a temporary folder, laid out the same way.
//
// Usage: node cloudflare-data.js <command> [argument]   with SITE_URL, DATA_TOKEN, and DATA_DIR set
//   wait               until the site accepts the token
//   export <db_path>   write the site's records to a new SQLite file
//   import <db_path>   replace the site's records with a SQLite file's
//   list-assets        the asset entries, as `ls` shows them on a server
//   get-assets         download the entries named in incoming/asset-list to assets/
//   put-assets         upload everything in assets/
//   check-assets       whether the site has every asset the records in db.sqlite3 use
//   restore-history <time or bookmark>   go there, uploads included, and print the bookmark that undoes it
//   purge-translations <language>

import { createReadStream, createWriteStream, openAsBlob } from 'node:fs';
import { mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { dump_records, load_records } from '../src/lib/server/backends/sqlite_dump.ts';
import { referenced_assets } from './asset-references.js';

const [command, argument] = process.argv.slice(2);
const { SITE_URL, DATA_TOKEN, DATA_DIR } = process.env;
const assets_dir = join(DATA_DIR, 'assets');

const stem = (asset_id) => asset_id.slice(0, -extname(asset_id).length || undefined);
function file_path(file) {
	const [asset_id, variant] = file;
	if (!file.filter(Boolean).every((name) => /^[\w-]+\.\w+$/.test(name)))
		throw new Error(`Invalid asset file: ${file.join('/')}`);
	return variant ? join(assets_dir, stem(asset_id), variant) : join(assets_dir, asset_id);
}

function request(path, options) {
	return fetch(new URL(`/_data/${path}`, SITE_URL), {
		...options,
		redirect: 'manual',
		headers: { Authorization: `Bearer ${DATA_TOKEN}` }
	});
}

async function transfer(path, options) {
	const response = await request(path, options);
	if (response.status !== 200)
		throw new Error(`${path}: ${response.status} ${(await response.text()).slice(0, 500)}`);
	return response;
}

const list_files = async () => (await transfer('assets')).json();

/** The originals, and the folder of an original's variants; one whose original is missing was cut off. */
function entries_of(files) {
	const originals = files.filter(([, variant]) => !variant).map(([asset_id]) => asset_id);
	const with_variants = new Set(files.filter(([, variant]) => variant).map(([id]) => id));
	return originals.flatMap((id) => (with_variants.has(id) ? [id, stem(id)] : [id]));
}

const commands = {
	async wait() {
		// A new token takes a moment to reach the site.
		for (let attempt = 0; attempt < 30; attempt++) {
			const response = await request('assets').catch(() => null);
			if (response?.status === 200) return;
			await new Promise((resolve) => setTimeout(resolve, 2000));
		}
		throw new Error(
			`${SITE_URL} does not accept data transfers. Is this version deployed there, and is it the site named above?`
		);
	},

	async export() {
		const dump = await transfer('records');
		const db = new DatabaseSync(argument);
		db.exec('BEGIN');
		load_records(db, [await dump.bytes()]);
		db.exec('COMMIT');
		db.close();
	},

	async import() {
		const db = new DatabaseSync(argument, { readOnly: true });
		await transfer('records', { method: 'PUT', body: [...dump_records(db)].join('') });
	},

	async 'list-assets'() {
		console.log(['# assets', ...entries_of(await list_files())].join('\n'));
	},

	async 'get-assets'() {
		const wanted = new Set(
			(await readFile(join(DATA_DIR, 'incoming', 'asset-list'), 'utf8')).trim().split('\n')
		);
		for (const file of await list_files()) {
			const [asset_id, variant] = file;
			if (!wanted.has(variant ? stem(asset_id) : asset_id)) continue;
			const path = file_path(file);
			await mkdir(join(path, '..'), { recursive: true });
			const { body } = await transfer(`assets/${file.filter(Boolean).join('/')}`);
			await pipeline(Readable.fromWeb(body), createWriteStream(path));
		}
	},

	async 'put-assets'() {
		const remote = (await list_files()).map(([asset_id]) => asset_id);
		const local = await readdir(assets_dir, { withFileTypes: true });
		const originals = local.filter((entry) => entry.isFile()).map((entry) => entry.name);
		for (const { name } of local.filter((entry) => entry.isDirectory())) {
			const asset_id = [...originals, ...remote].find((id) => stem(id) === name);
			if (!asset_id) throw new Error(`No original for the files in ${name}.`);
			for (const variant of await readdir(join(assets_dir, name))) await put([asset_id, variant]);
		}
		// Originals last: list-assets shows an asset once its original is there, so it is complete.
		for (const asset_id of originals) await put([asset_id, '']);
	},

	async 'check-assets'() {
		const db = new DatabaseSync(join(DATA_DIR, 'db.sqlite3'), { readOnly: true });
		const present = new Set(entries_of(await list_files()));
		const referenced = [...referenced_assets(db)];
		const missing = referenced.filter((asset_id) => !present.has(asset_id));
		if (missing.length) throw new Error(`Missing referenced assets: ${missing.join(', ')}`);
		console.log(`OK: all ${referenced.length} referenced assets present`);
	},

	async 'restore-history'() {
		const undo = await (await transfer('history', { method: 'PUT', body: argument })).text();
		// Stops the site before it can answer.
		await request('restart', { method: 'PUT' }).catch(() => {});
		await commands.wait();
		console.log(undo);
	},

	async 'purge-translations'() {
		const count = await (await transfer(`translations/${argument}`, { method: 'DELETE' })).json();
		console.log(`OK: purged ${argument} translations from ${count} document(s)`);
	}
};

async function put(file) {
	const path = file_path(file);
	const hash = createHash('sha256');
	await pipeline(createReadStream(path), hash);
	const written = await (
		await transfer(`assets/${file.filter(Boolean).join('/')}`, {
			method: 'PUT',
			body: await openAsBlob(path)
		})
	).json();
	if (written.sha256 !== hash.digest('hex') || written.bytes_written !== (await stat(path)).size)
		throw new Error(`${file.join('/')} arrived damaged. Try again.`);
}

try {
	await commands[command]();
} catch (error) {
	console.error(`Error: ${error.message}`);
	process.exitCode = 1;
}
