// Side-effect boot module for the automated backup layer. Imported by
// start-app.js after run-promote.js and before the server module opens the
// database. No-op unless BUCKET_NAME is set. Synchronous work uses spawnSync
// — a top-level await here would trip the same Node top-level-await exit
// issue run-promote.js documents.
//
// Litestream runs as a supervised sidecar, deliberately NOT via
// `litestream replicate -exec`: with -exec, litestream is the parent and a
// litestream crash takes the site down. Replication failure must degrade to
// "no replication + loud logs", never to an outage.
//
// In order:
//   1. Disaster recovery (blocking): empty volume → restore DB from bucket,
//      then download the assets it references.
//   2. Reset litestream's local state if it belongs to another bucket.
//   3. Start litestream replication as a supervised sidecar: if it dies, the
//      site stays up and replication restarts with backoff.
//   4. Asset reconciliation sweep (non-blocking, alongside the server).

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Mark this process (and every child spawned below) as the deployed runtime.
// The automatic bucket writes — asset mirror, daily snapshot — only activate
// under this flag, so dev servers and local previews can never write to the
// bucket, even with credentials present (see backup_enabled in src/lib/server/s3.ts).
process.env.EDITABLE_DEPLOYED = '1';

const DATA_DIR = process.env.DATA_DIR || '/data';
const DB_PATH = join(DATA_DIR, 'db.sqlite3');
const LITESTREAM_STATE = join(DATA_DIR, '.db.sqlite3-litestream');
const BUCKET_FILE = join(LITESTREAM_STATE, 'bucket');
const CONFIG = fileURLToPath(new URL('./litestream.yml', import.meta.url));
const script = (name) => fileURLToPath(new URL(name, import.meta.url));

/** @type {import('node:child_process').ChildProcess | undefined} */
let sidecar;
let shutting_down = false;
let backoff_ms = 1000;

function start_replication() {
	sidecar = spawn('litestream', ['replicate', '-config', CONFIG], { stdio: 'inherit' });
	sidecar.on('error', (err) => {
		console.error(
			'[backup] Failed to start litestream (replication OFF, site stays up):',
			err.message
		);
	});
	sidecar.on('exit', (code) => {
		if (shutting_down) return;
		console.error(
			`[backup] litestream exited (code ${code}) — replication down, site stays up. Restarting in ${backoff_ms / 1000}s…`
		);
		setTimeout(start_replication, backoff_ms).unref();
		backoff_ms = Math.min(backoff_ms * 2, 60_000);
	});
}

// A replica that has ever synced keeps at least one level 0 file, even when
// idle. If the bucket cannot be read, it does not count as empty.
function replica_is_empty() {
	const { status, stdout } = spawnSync(
		'litestream',
		['ltx', '-config', CONFIG, '-level', '0', '-json', DB_PATH],
		{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], timeout: 15_000 }
	);
	return status === 0 && stdout.trim() === '[]';
}

// Litestream's local state only fits the bucket it was built with. In any
// other bucket, replication stalls or writes backups that cannot be restored,
// so a new, emptied, or previously used bucket starts over with a snapshot.
function match_state_to_bucket() {
	const bucket = `${process.env.AWS_ENDPOINT_URL_S3}/${process.env.BUCKET_NAME}`;
	if (existsSync(LITESTREAM_STATE)) {
		const known = existsSync(BUCKET_FILE) && readFileSync(BUCKET_FILE, 'utf8') === bucket;
		if (known && !replica_is_empty()) return;
		console.log('[backup] Starting replication to this bucket with a fresh snapshot.');
		const { status } = spawnSync('litestream', ['reset', '-config', CONFIG, DB_PATH], {
			stdio: 'inherit'
		});
		if (status !== 0) return;
	}
	mkdirSync(LITESTREAM_STATE, { recursive: true });
	writeFileSync(BUCKET_FILE, bucket);
}

for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, () => {
		shutting_down = true;
		sidecar?.kill('SIGTERM');
	});
}

if (process.env.BUCKET_NAME) {
	// 1. Disaster recovery — only ever acts on a volume with no database.
	if (!existsSync(DB_PATH)) {
		console.log('[backup] No database on volume — attempting restore from bucket…');
		spawnSync('litestream', ['restore', '-if-db-not-exists', '-config', CONFIG, DB_PATH], {
			stdio: 'inherit'
		});
		if (existsSync(DB_PATH)) {
			console.log('[backup] Database restored — downloading referenced assets…');
			spawnSync('node', ['--disable-warning=ExperimentalWarning', script('./restore-assets.js')], {
				stdio: 'inherit'
			});
		} else {
			console.log('[backup] Nothing to restore (empty bucket) — starting fresh.');
		}
	}

	// 2. A new, emptied, or previously used bucket.
	match_state_to_bucket();

	// 3. Continuous replication.
	start_replication();

	// 4. Reconciliation sweep — upload-only, must not delay the server.
	spawn('node', [script('./mirror-sweep.js')], { stdio: 'inherit' });
}
