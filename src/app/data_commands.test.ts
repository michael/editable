import { beforeEach, afterEach, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import initial_schema from '#app/migrations/sqlite/20260803T131059242Z_editable_initial_schema.js';
import translations_schema from '#app/migrations/sqlite/20260923T180000000Z_editable_translations.js';
import type { SqliteStorage } from '#lib/server/backends/sqlite_backend.js';

const project_dir = resolve('.');
const script_path = join(project_dir, 'scripts/data.sh');
let directory: string;
let local_dir: string;
let remote_dir: string;

function seed(data_dir: string, title: string) {
	mkdirSync(join(data_dir, 'assets'), { recursive: true });
	writeFileSync(join(data_dir, 'assets', 'asset.webp'), 'test asset');
	const db = new DatabaseSync(join(data_dir, 'db.sqlite3'));
	try {
		initial_schema.up({ db } as SqliteStorage);
		translations_schema.up({ db } as SqliteStorage);
		db.prepare('INSERT INTO documents (document_id, type, data) VALUES (?, ?, ?)').run(
			'page',
			'page',
			JSON.stringify({ title, nodes: { image: { type: 'image', src: 'asset.webp' } } })
		);
		for (const language of ['de', 'es'])
			db.prepare('INSERT INTO translations VALUES (?, ?, ?, ?)').run('page', language, '{}', 'now');
		db.prepare('INSERT INTO asset_refs VALUES (?, ?)').run('asset.webp', 'page');
	} finally {
		db.close();
	}
}
function stored_languages(data_dir: string) {
	const db = new DatabaseSync(join(data_dir, 'db.sqlite3'), { readOnly: true });
	try {
		return db.prepare('SELECT language FROM translations ORDER BY language').all();
	} finally {
		db.close();
	}
}
function options() {
	return {
		cwd: directory,
		env: {
			...process.env,
			DATA_DIR: local_dir,
			DEPLOY_DRIVER: 'ssh',
			DEPLOY_HOST: 'fixture',
			DEPLOY_NAME: 'fixture',
			REMOTE_APP_DIR: project_dir,
			REMOTE_DATA_DIR: remote_dir,
			HOST_DATA_DIR: remote_dir,
			REMOTE_EXEC: '',
			RESTART_CMD: `sh ${join(directory, 'restart.sh')}`,
			PATH: `${join(directory, 'bin')}:${process.env.PATH}`
		},
		encoding: 'utf8' as const
	};
}
function run(...args: string[]) {
	try {
		return execFileSync('bash', [script_path, ...args], options());
	} catch (err) {
		throw new Error(`${err.message}\n${err.stdout}\n${err.stderr}`, { cause: err });
	}
}
beforeEach(() => {
	directory = mkdtempSync(join(tmpdir(), 'data-command-targets-'));
	local_dir = join(directory, 'local');
	remote_dir = join(directory, 'remote');
	seed(local_dir, 'Local');
	seed(remote_dir, 'Remote');
	mkdirSync(join(directory, 'bin'));
	// Execute the remote helper locally; no real SSH or deployment is contacted.
	writeFileSync(
		join(directory, 'bin', 'ssh'),
		'#!/bin/bash\ncommand_text="${@: -1}"\nexec sh -c "$command_text"\n',
		{ mode: 0o755 }
	);
	writeFileSync(
		join(directory, 'bin', 'scp'),
		'#!/bin/bash\n[ "$1" = "-q" ] && shift\ncp "${1#fixture:}" "${2#fixture:}"\n',
		{ mode: 0o755 }
	);
	writeFileSync(
		join(directory, 'restart.sh'),
		`mv '${remote_dir}/incoming/db.sqlite3' '${remote_dir}/db.sqlite3'\n`
	);
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

it('defaults maintenance to local, backs up before restoring, and leaves the remote database alone', () => {
	expect(run('translations')).toContain('Local translations');
	expect(run('verify')).toContain('Local database and assets are healthy');
	expect(run('backup')).toContain('Local backup');
	const backup = readdirSync(join(directory, 'data-backups'))[0];
	expect(run('backups')).toContain(backup);
	run('purge-translations', 'es', '--yes');
	expect(stored_languages(local_dir)).toEqual([{ language: 'de' }]);
	expect(stored_languages(remote_dir)).toHaveLength(2);
	run('restore', backup, '--yes');
	expect(stored_languages(local_dir)).toHaveLength(2);
	expect(readdirSync(join(directory, 'data-backups'))).toHaveLength(3);
});

it('routes all six maintenance commands remotely only with --remote', () => {
	expect(run('translations', '--remote')).toMatch(/^→ VPS: fixture\n→ Remote translations/);
	expect(run('verify', '--remote')).toContain("'fixture' is healthy");
	run('backup', '--remote');
	const backup = readdirSync(join(directory, 'data-backups'))[0];
	expect(run('backups', '--remote')).toContain(backup);
	run('purge-translations', 'es', '--yes', '--remote');
	expect(stored_languages(remote_dir)).toEqual([{ language: 'de' }]);
	expect(stored_languages(local_dir)).toHaveLength(2);
	run('restore', '--remote', backup, '--yes');
	expect(stored_languages(remote_dir)).toHaveLength(2);
	expect(stored_languages(local_dir)).toHaveLength(2);
});

it('rejects obsolete target flags and flags on commands with fixed scope before touching data', () => {
	for (const args of [
		['translations', '--local'],
		['reset', '--remote', '--yes'],
		['pull', '--remote'],
		['purge-translations', 'es', '--unknown', '--yes']
	]) {
		expect(spawnSync('bash', [script_path, ...args], options()).status).not.toBe(0);
	}
	expect(stored_languages(local_dir)).toHaveLength(2);
	expect(stored_languages(remote_dir)).toHaveLength(2);
});

it('points out a Cloudflare address without https://', () => {
	const { env, ...rest } = options();
	const result = spawnSync('bash', [script_path, 'verify', '--remote'], {
		...rest,
		env: { ...env, DEPLOY_DRIVER: '', DEPLOY_HOST: 'my-site.my-account.workers.dev' }
	});
	expect(result.status).toBe(1);
	expect(result.stderr).toContain("set DEPLOY_HOST='https://my-site.my-account.workers.dev'");
});

it('finds a site on Cloudflare through wrangler.jsonc, unless DEPLOY_HOST names another', () => {
	// Copied, since the script reads the files next to it. This stand-in shows where it would connect.
	mkdirSync(join(directory, 'scripts'));
	const script = join(directory, 'scripts', 'data.sh');
	copyFileSync(script_path, script);
	writeFileSync(
		join(directory, 'scripts', 'cloudflare-data.js'),
		'console.log(process.env.SITE_URL); process.exitCode = 1;'
	);
	const { env, ...rest } = options();
	const target = (vars: string, deploy = {}, name = '"name": "my-site",') => {
		writeFileSync(
			join(directory, 'wrangler.jsonc'),
			`{\n\t${name}\n\t"bindings": [{ "name": "SITE" }],\n\t// "ORIGIN": "https://commented.out",\n\t"vars": { "LANGUAGES": "en"${vars} }\n}`
		);
		const { stdout, stderr } = spawnSync('bash', [script, 'verify', '--remote'], {
			...rest,
			env: {
				...env,
				DEPLOY_DRIVER: '',
				DEPLOY_HOST: '',
				DEPLOY_NAME: '',
				FLY_APP: '',
				DATA_TOKEN: 'token',
				...deploy
			}
		});
		return stdout + stderr;
	};
	const origin = ', "ORIGIN": "https://my-site.example.com"';
	expect(target(origin)).toBe('→ Cloudflare: my-site\nhttps://my-site.example.com\n');
	expect(target(origin, { DEPLOY_HOST: 'http://localhost:8787' })).toContain(
		'http://localhost:8787'
	);
	expect(target(origin, { DEPLOY_HOST: 'root@203.0.113.10' })).toContain('VPS: 203.0.113.10');
	expect(target(origin, { DEPLOY_DRIVER: 'fly' })).toContain('No app configured');
	expect(target('')).toContain('No app configured');
	writeFileSync(join(directory, 'fly.toml'), 'app = "my-fly-site"\n');
	expect(target(origin)).toContain('Both fly.toml and wrangler.jsonc name a site');
	expect(target(origin, { DEPLOY_DRIVER: 'cloudflare' })).toContain('https://my-site.example.com');
	expect(target(origin, { DEPLOY_HOST: 'root@203.0.113.10' })).toContain('VPS: 203.0.113.10');
	rmSync(join(directory, 'fly.toml'));
	expect(target(origin, {}, '// "name": "my-site",')).toContain('set the name');
	expect(target(', "ORIGIN": "my-site.example.com"')).toContain('No site configured');
});

it('refuses a local restore while the database is open', () => {
	run('backup');
	const backup = readdirSync(join(directory, 'data-backups'))[0];
	writeFileSync(join(directory, 'bin', 'lsof'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
	const result = spawnSync('bash', [script_path, 'restore', backup, '--yes'], options());
	expect(result.status).not.toBe(0);
	expect(result.stderr).toContain('stop the dev server before restoring');
	expect(stored_languages(local_dir)).toHaveLength(2);
	expect(readdirSync(join(directory, 'data-backups'))).toHaveLength(1);
});

it('rejects missing assets before replacing local data on restore', () => {
	run('backup');
	const backup = readdirSync(join(directory, 'data-backups'))[0];
	run('purge-translations', 'es', '--yes');
	rmSync(join(local_dir, 'assets', 'asset.webp'));
	const result = spawnSync('bash', [script_path, 'restore', backup, '--yes'], options());
	expect(result.status).not.toBe(0);
	expect(result.stderr).toContain('Missing 1 referenced asset');
	expect(stored_languages(local_dir)).toEqual([{ language: 'de' }]);
	expect(readdirSync(join(directory, 'data-backups'))).toHaveLength(2);
	expect(spawnSync('bash', [script_path, 'verify'], options()).status).not.toBe(0);
});
