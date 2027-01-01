import { createHash } from 'node:crypto';
import { version } from '$app/env';
import { getRequestEvent } from '$app/server';
import { ORIGIN, PUBLISH_ORIGIN } from '$app/env/private';
import { get_saved_states, get_site_content, type SiteContent } from '#app/page_browser_data.js';
import {
	has_bucket,
	publish_state,
	stop_static_site,
	write_static_site
} from '#app/server_publisher.js';
import { site, site_url } from '#app/server_site.js';
import { backend } from '#app/services.js';

/** The origin of PUBLISH_ORIGIN, or null when it is no URL or names the site you edit, which would redirect to itself. */
export function parse_publish_origin(): string | null {
	const url = URL.parse(PUBLISH_ORIGIN ?? '');
	if (!url || !/^https?:$/.test(url.protocol)) return null;
	return url.host === URL.parse(ORIGIN)?.host ? null : url.origin;
}

/** Where the Publish button publishes to, or null when the deployment has no bucket for it. */
export function publish_origin(): string | null {
	// A host serving several sites has no bucket for each.
	return has_bucket() && !getRequestEvent().locals.site ? parse_publish_origin() : null;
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

export async function publish_status() {
	const { running, failed, stopped, progress } = publish_state();
	return {
		running,
		failed,
		stopped,
		progress: running ? progress : undefined,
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

/** Names what renders the public site: the deployed code, and the settings every page shows. */
const build_id = () => JSON.stringify([version, parse_publish_origin(), site.languages]);

/** Whether the public site still comes from other code, such as from before an update. */
const is_updated = async () => (await backend.get_setting('published_build')) !== build_id();

/** How many entries list_changes has, without reading any content. */
export async function count_changes(): Promise<number | null> {
	const published = await get_published_content();
	if (!published) return null;
	const states = await get_saved_states();
	const ids = new Set([...Object.keys(published), ...Object.keys(states)]);
	const edited = [...ids].filter((id) => published[id]?.state !== states[id]).length;
	return edited + Number(await is_updated());
}

export type ContentChange = {
	title: string;
	/** The page's path, or '' for what every page shows, such as the navigation. */
	path: string;
	type: 'new' | 'edited' | 'deleted';
};

/** What was edited or deployed since the last publish, or null when nothing was published yet. */
export async function list_changes(): Promise<ContentChange[] | null> {
	const published = await get_published_content();
	if (!published) return null;
	const current = await get_site_content();
	const changes: ContentChange[] = [];
	if (await is_updated()) changes.push({ title: 'Website update', path: '', type: 'edited' });
	for (const [id, content] of Object.entries(current)) {
		if (published[id]?.state === content.state) continue;
		const { title, path } = content;
		changes.push({ title, path, type: published[id] ? 'edited' : 'new' });
	}
	for (const [id, { title, path }] of Object.entries(published))
		if (!current[id]) changes.push({ title, path, type: 'deleted' });
	return changes;
}

/** Names what a publish is made from: the content, and what renders it. */
function content_id(content: SiteContent): string {
	const states = Object.entries(content).map(([id, { state }]) => `${id} ${state}`);
	return createHash('sha256')
		.update(JSON.stringify([build_id(), site.origin, states.sort()]))
		.digest('hex');
}

/**
 * What a publish renders, given the content_id of the one in place. When nothing but the content of
 * pages was edited since, only their paths, since no other page shows it. Otherwise paths is null,
 * for all of them.
 */
export async function plan_rendering(published_id: string | null) {
	const current = await get_site_content();
	const id = content_id(current);
	const published = await get_published_content();
	const is_in_place = published && content_id(published) === published_id;
	if (!is_in_place) return { id, paths: null };
	const paths: string[] = [];
	for (const document_id of new Set([...Object.keys(published), ...Object.keys(current)])) {
		const before = published[document_id];
		const after = current[document_id];
		if (before?.state === after?.state) continue;
		// New, deleted, or moved, or on every page, such as the navigation.
		if (!after?.path || before?.path !== after.path) return { id, paths: null };
		paths.push(after.path);
	}
	// Publishing without an edit renders everything, for what Editable cannot know of.
	return { id, paths: paths.length ? paths : null };
}

/** Start publishing, unless it is under way. It outlasts the request, since a first upload is long. */
export function start_publishing() {
	const state = publish_state();
	if (state.running) return;
	state.running = true;
	state.failed = false;
	state.stopped = false;
	state.progress = undefined;
	void publish()
		.catch((err) => {
			if (state.stopped) return;
			console.error('Publishing failed:', err);
			state.failed = true;
		})
		.finally(() => (state.running = false));
}

/** Stop publishing. What is live by then stays, and the next publish completes it. */
export function stop_publishing() {
	if (!publish_state().running) return;
	publish_state().stopped = true;
	stop_static_site();
}

async function publish() {
	// Taken before rendering: what another process changes meanwhile, such as an import, still counts.
	const published_at = new Date().toISOString();
	const published_content = JSON.stringify(await get_site_content());
	if (publish_state().stopped) return;
	await write_static_site(parse_publish_origin()!);
	await backend.save_documents({
		settings: [
			{ key: 'published_at', value: published_at },
			{ key: 'published_content', value: published_content },
			{ key: 'published_build', value: build_id() }
		]
	});
}
