// Publishes a new site to a bucket in memory, with the server from `pnpm build`.
// Run by `pnpm test:publish`, which builds it first. The tests build on each other, in order.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, test } from 'node:test';

const folder = mkdtempSync(join(tmpdir(), 'editable-publish-test-'));
// As if it were in static/ when the site was built.
const static_file = 'build/client/publish-test.html';

/** The bucket's files by key, and the keys written since the last publish began. */
const bucket = new Map();
let written = [];
/** What the last publish reported on its way. */
let progress = [];
/** A key the bucket refuses to write, to make a publish fail on the way. */
let refused = null;

const s3 = createServer(async (request, response) => {
	const url = new URL(request.url, 'http://localhost');
	const key = decodeURIComponent(url.pathname.split('/').slice(2).join('/'));
	// A failing publish exits in the middle of other uploads, which are then not stored.
	const chunks = await Array.fromAsync(request).catch(() => null);
	if (!chunks) return;
	const body = Buffer.concat(chunks);
	if (request.method === 'PUT') {
		if (key === refused) response.statusCode = 403;
		else {
			written.push(key);
			bucket.set(key, String(body));
		}
		response.end();
	} else if (request.method === 'DELETE') {
		bucket.delete(key);
		response.end();
	} else if (url.searchParams.has('list-type')) {
		const keys = [...bucket.keys()].filter((key) => key.startsWith(url.searchParams.get('prefix')));
		response.end(keys.map((key) => `<Key>${key}</Key>`).join(''));
	} else {
		if (!bucket.has(key)) response.statusCode = 404;
		response.end(bucket.get(key));
	}
});

/** Run the script as the Publish button does, or into a folder; returns its exit code. */
async function render(target = '--s3') {
	written = [];
	progress = [];
	const child = spawn(process.execPath, ['scripts/render-static.js', target], {
		stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
		env: {
			PATH: process.env.PATH,
			DATA_DIR: join(folder, 'data'),
			LANGUAGES: 'en',
			ADMIN_PASSWORD: 'test',
			ORIGIN: 'https://edit.example.com',
			PUBLISH_ORIGIN: 'https://example.com',
			PUBLISH_BUCKET_NAME: 'test',
			PUBLISH_ENDPOINT_URL_S3: `http://127.0.0.1:${s3.address().port}`,
			PUBLISH_REGION: 'auto',
			PUBLISH_ACCESS_KEY_ID: 'test',
			PUBLISH_SECRET_ACCESS_KEY: 'test'
		}
	});
	child.on('message', (message) => progress.push(message));
	const errors = Array.fromAsync(child.stderr);
	const [code] = await once(child, 'close');
	return { code, errors: String(Buffer.concat(await errors)) };
}

async function publish() {
	const { code, errors } = await render();
	assert.equal(code, 0, errors);
}

function edit(change) {
	const db = new DatabaseSync(join(folder, 'data/db.sqlite3'), { timeout: 5000 });
	change(db);
	db.close();
}

const add_slug = (db, slug, document_id, is_active = 1) =>
	db
		.prepare(
			'INSERT INTO document_slugs (slug, document_id, is_active, created_at) VALUES (?, ?, ?, ?)'
		)
		.run(slug, document_id, is_active, new Date().toISOString());

/** Copy the home page, with another title and the given link. */
function add_page(db, document_id, title, href) {
	const { value: home_id } = db
		.prepare("SELECT value FROM site_settings WHERE key = 'home_page_id'")
		.get();
	const home = db.prepare('SELECT * FROM documents WHERE document_id = ?').get(home_id);
	const data = JSON.parse(home.data.replaceAll(home_id, document_id));
	data.nodes[document_id].title = { content: title, marks: [], annotations: [] };
	for (const node of Object.values(data.nodes)) if (typeof node.href === 'string') node.href = href;
	const row = { ...home, document_id, data: JSON.stringify(data) };
	const columns = Object.keys(row);
	db.prepare(`INSERT INTO documents (${columns}) VALUES (${columns.map(() => '?')})`).run(
		...Object.values(row)
	);
}

/** Note the content as published, as the Publish button does once it is (see get_site_content). */
function remember_published() {
	edit((db) => {
		const slugs = db.prepare('SELECT slug FROM document_slugs WHERE document_id = ? AND is_active');
		const content = db.prepare('SELECT document_id, type, version FROM documents').all();
		const published = content.map(({ document_id, type, version }) => {
			const slug = slugs.get(document_id)?.slug ?? '';
			const path = type === 'page' ? `/${slug}` : '';
			return [document_id, { title: '', path, state: `${slug} ${version}` }];
		});
		db.prepare("INSERT OR REPLACE INTO site_settings VALUES ('published_content', ?)").run(
			JSON.stringify(Object.fromEntries(published))
		);
	});
}

/** Give a page another title and version, as saving it does. */
const retitle = (db, document_id, title) => {
	const { data: json } = db
		.prepare('SELECT data FROM documents WHERE document_id = ?')
		.get(document_id);
	const data = JSON.parse(json);
	data.nodes[document_id].title = { content: title, marks: [], annotations: [] };
	db.prepare('UPDATE documents SET data = ?, version = ? WHERE document_id = ?').run(
		JSON.stringify(data),
		title,
		document_id
	);
};

const manifest_keys = () => [...bucket.keys()].filter((key) => key.startsWith('.published'));

before(async () => {
	writeFileSync(static_file, 'static');
	s3.listen(0, '127.0.0.1');
	await once(s3, 'listening');
});

after(() => {
	s3.close();
	rmSync(static_file, { force: true });
	rmSync(folder, { recursive: true, force: true });
});

test('publishes a new site, and then only what changed', async () => {
	await publish();
	for (const key of ['index.html', '__data.json', '404.html', 'index.md', 'sitemap.xml'])
		assert.ok(bucket.has(key), key);
	assert.match(bucket.get('sitemap.xml'), /https:\/\/example\.com\//);
	assert.equal(bucket.get('publish-test.html'), 'static');
	const building = progress.findLast(({ phase }) => phase === 'building');
	assert.equal(building.done, building.total);
	// Every file but the list, which is written before and after.
	const files = written.length - 2;
	assert.deepEqual(progress.at(-1), { phase: 'uploading', done: files, total: files });
	// Served for unknown URLs at any depth.
	assert.match(bucket.get('404.html'), /import\("\/_app\//);
	assert.match(bucket.get('404.html'), /base: "",/);
	assert.doesNotMatch(bucket.get('404.html'), /"\.\.?\//);

	await publish();
	assert.deepEqual(written, []);
});

test('publishes pages at their URL, with redirects, despite a malformed link', async () => {
	edit((db) => {
		add_page(db, 'test_page', 'Unlisted page', '/50%-off');
		add_slug(db, 'unlisted', 'test_page');
		add_slug(db, 'earlier', 'test_page', 0);
	});
	await publish();
	assert.match(bucket.get('unlisted'), /<title>Unlisted page/);
	assert.match(bucket.get('earlier'), /url=\/unlisted"/);
	assert.equal(JSON.parse(bucket.get('earlier/__data.json')).location, '/unlisted');
});

test('names unlisted pages only in a file that cannot be guessed', () => {
	assert.doesNotMatch(bucket.get('sitemap.xml') + bucket.get('llms.txt'), /unlisted/);
	assert.equal(manifest_keys().length, 1);
	assert.match(manifest_keys()[0], /^\.published-[0-9a-f-]{36}\.json$/);
});

test('repairs what a failed publish left', async () => {
	edit((db) => {
		add_page(db, 'test_news', 'News', '/');
		add_slug(db, 'news', 'test_news');
	});
	refused = 'news.md';
	assert.notEqual((await render()).code, 0);
	refused = null;

	// Deleted before the next publish, which has to remove what the failed one uploaded.
	edit((db) => db.exec("DELETE FROM document_slugs WHERE document_id = 'test_news'"));
	await publish();
	const { phase, done, total } = progress.at(-1);
	assert.ok(phase === 'removing' && done === total, phase);
	assert.deepEqual(
		[...bucket.keys()].filter((key) => key.startsWith('news')),
		[]
	);
	assert.equal(manifest_keys().length, 1);

	await publish();
	assert.deepEqual(written, []);
});

test('continues a failed publish where it stopped', async () => {
	const names = Array.from({ length: 150 }, (_, index) => `many-${index}`);
	edit((db) => {
		for (const name of names) {
			add_page(db, `test_${name}`, name, '/');
			add_slug(db, name, `test_${name}`);
		}
	});
	refused = 'many-149';
	assert.notEqual((await render()).code, 0);
	refused = null;
	const first = new Set(written);

	await publish();
	const again = written.filter((key) => key.startsWith('many-') && first.has(key));
	assert.ok(names.every((name) => bucket.has(name)));
	// Only the last, unfinished batch of 200 files is written again.
	assert.ok(first.size > 200 && again.length < 200, `${again.length} of ${first.size}`);

	await publish();
	assert.deepEqual(written, []);
});

test('renders only edited pages, and keeps the rest', async () => {
	remember_published();
	const before = new Map(bucket);
	edit((db) => retitle(db, 'test_page', 'Corrected page'));
	await publish();
	assert.deepEqual(progress[0], { phase: 'building', done: 1, total: 1 });
	assert.match(bucket.get('unlisted'), /<title>Corrected page/);
	assert.match(bucket.get('unlisted.md'), /Corrected page/);
	assert.deepEqual(written.filter((key) => !manifest_keys().includes(key)).sort(), [
		'unlisted',
		'unlisted.md',
		'unlisted/__data.json'
	]);
	assert.deepEqual([...bucket.keys()].sort(), [...before.keys()].sort());

	// What was left out is as it would have been.
	remember_published();
	await publish();
	assert.deepEqual(written, []);
	assert.ok(progress[0].total > 100);
});

test('renders every page after an edit that was not published to the end', async () => {
	edit((db) => retitle(db, 'test_page', 'Interrupted page'));
	refused = 'unlisted';
	assert.notEqual((await render()).code, 0);
	assert.equal(progress[0].total, 1);
	refused = null;
	await publish();
	assert.ok(progress[0].total > 100);
	assert.match(bucket.get('unlisted'), /<title>Interrupted page/);
});

test('keeps the home page when another page has the URL /index', async () => {
	edit((db) => {
		add_page(db, 'test_index', 'Not the home page', '/');
		add_slug(db, 'index', 'test_index');
	});
	const target = join(folder, 'site');
	const { code, errors } = await render(target);
	assert.equal(code, 0, errors);
	assert.doesNotMatch(readFileSync(join(target, 'index.html'), 'utf8'), /<title>Not the home page/);
	assert.match(readFileSync(join(target, 'unlisted.html'), 'utf8'), /<title>Interrupted page/);

	await publish();
	assert.doesNotMatch(bucket.get('index.html'), /<title>Not the home page/);
});
