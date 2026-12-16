import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { getRequestEvent } from '$app/server';
import {
	ORIGIN,
	PUBLISH_ACCESS_KEY_ID,
	PUBLISH_BUCKET_NAME,
	PUBLISH_ENDPOINT_URL_S3,
	PUBLISH_ORIGIN,
	PUBLISH_REGION,
	PUBLISH_SECRET_ACCESS_KEY
} from '$app/env/private';
import { get_saved_states, get_site_content, type SiteContent } from '#app/page_browser_data.js';
import { site_url } from '#app/server_site.js';
import { backend } from '#app/services.js';

// Publishing renders the site in a process of its own, with the server built for it, and uploads
// what changed since the last time to the bucket (see scripts/render-static.js).

/** The origin of PUBLISH_ORIGIN, or null when it is no URL or names the site you edit, which would redirect to itself. */
export function parse_publish_origin(): string | null {
	const url = URL.parse(PUBLISH_ORIGIN ?? '');
	if (!url || !/^https?:$/.test(url.protocol)) return null;
	return url.host === URL.parse(ORIGIN)?.host ? null : url.origin;
}

const is_configured = () =>
	PUBLISH_BUCKET_NAME &&
	(PUBLISH_ENDPOINT_URL_S3 || PUBLISH_REGION) &&
	PUBLISH_ACCESS_KEY_ID &&
	PUBLISH_SECRET_ACCESS_KEY;

/** Where the Publish button publishes to, or null when the deployment has no bucket for it. */
export function publish_origin(): string | null {
	// A host serving several sites has no bucket for each.
	return is_configured() && !getRequestEvent().locals.site ? parse_publish_origin() : null;
}

/**
 * Where visitors who are not signed in go instead of this page, once the site
 * is published: to the same page there, or from the home page to the login,
 * which is how editors start.
 */
export async function live_site_redirect({ pathname, search }: URL): Promise<string | null> {
	const origin = publish_origin();
	if (!origin || !(await backend.get_setting('published_at'))) return null;
	return pathname === '/' ? `${site_url()}/login` : origin + pathname + search;
}

/** Ends a publish that hangs, such as on a stalled connection, so that another one can start. */
const TIME_LIMIT = 60 * 60 * 1000;

let running = false;
let failed = false;

export async function publish_status() {
	return {
		running,
		failed,
		published_at: await backend.get_setting('published_at'),
		change_count: running ? null : await count_changes()
	};
}

/** The site as last published, or null when it was not yet. */
async function get_published_content(): Promise<SiteContent | null> {
	const content = await backend.get_setting('published_content');
	return content && JSON.parse(content);
}

/** The path a page was last published at, or null when it is not on the live site. */
export async function get_published_path(document_id: string): Promise<string | null> {
	return (await get_published_content())?.[document_id]?.path ?? null;
}

/** How many entries list_changes has, without reading any content. */
export async function count_changes(): Promise<number | null> {
	const published = await get_published_content();
	if (!published) return null;
	const states = await get_saved_states();
	const ids = new Set([...Object.keys(published), ...Object.keys(states)]);
	return [...ids].filter((id) => published[id]?.state !== states[id]).length;
}

export type ContentChange = {
	title: string;
	/** The page's path, or '' for what every page shows, such as the navigation. */
	path: string;
	type: 'new' | 'edited' | 'deleted';
};

/** What was edited since the last publish, or null when nothing was published yet. */
export async function list_changes(): Promise<ContentChange[] | null> {
	const published = await get_published_content();
	if (!published) return null;
	const current = await get_site_content();
	const changes: ContentChange[] = [];
	for (const [id, content] of Object.entries(current)) {
		if (published[id]?.state === content.state) continue;
		const { title, path } = content;
		changes.push({ title, path, type: published[id] ? 'edited' : 'new' });
	}
	for (const [id, { title, path }] of Object.entries(published))
		if (!current[id]) changes.push({ title, path, type: 'deleted' });
	return changes;
}

/** Start publishing, unless it is under way. It outlasts the request, since a first upload is long. */
export function start_publishing() {
	if (running) return;
	running = true;
	failed = false;
	void publish()
		.catch((err) => {
			console.error('Publishing failed:', err);
			failed = true;
		})
		.finally(() => (running = false));
}

async function publish() {
	// Taken before rendering: what is edited meanwhile counts as a change, published or not.
	const published_at = new Date().toISOString();
	const published_content = JSON.stringify(await get_site_content());

	// In development the environment comes from .env; a deployment sets it.
	const child = spawn(
		process.execPath,
		[
			// Leaves room for the site itself on a server with 256 MB.
			'--max-old-space-size=64',
			'--env-file-if-exists=.env',
			'scripts/render-static.js',
			'--s3'
		],
		{ stdio: 'inherit', timeout: TIME_LIMIT }
	);
	const [code] = await once(child, 'exit');
	if (child.killed) throw new Error('The renderer was stopped, since it took too long.');
	if (code !== 0) throw new Error(`The renderer exited with ${code}.`);
	await backend.save_documents({
		settings: [
			{ key: 'published_at', value: published_at },
			{ key: 'published_content', value: published_content }
		]
	});
}
