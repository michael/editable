import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import {
	PUBLISH_ACCESS_KEY_ID,
	PUBLISH_BUCKET_NAME,
	PUBLISH_ENDPOINT_URL_S3,
	PUBLISH_REGION,
	PUBLISH_SECRET_ACCESS_KEY
} from '$app/env/private';

// How the site gets into its bucket. The Cloudflare build replaces this file with
// server_publisher.cloudflare.ts.

export type PublishState = {
	running: boolean;
	failed: boolean;
	/** Whether an editor stopped it. */
	stopped?: boolean;
	/** Pages built, or files uploaded or removed so far, once known. */
	progress?: { phase: 'building' | 'uploading' | 'removing'; done: number; total: number };
};

const state: PublishState = { running: false, failed: false };
let child: ChildProcess | undefined;
export const publish_state = () => state;

export const has_bucket = () =>
	!!PUBLISH_BUCKET_NAME &&
	!!(PUBLISH_ENDPOINT_URL_S3 || PUBLISH_REGION) &&
	!!PUBLISH_ACCESS_KEY_ID &&
	!!PUBLISH_SECRET_ACCESS_KEY;

/** End the publish under way, which has set `stopped`. */
export const stop_static_site = () => void child?.kill();

/** Ends a publish that hangs, such as on a stalled connection, so that another one can start. */
const TIME_LIMIT = 60 * 60 * 1000;

/** Render the site and upload what changed, in a process of its own (see scripts/render-static.js). */
export async function write_static_site(_origin: string) {
	// In development the environment comes from .env; a deployment sets it.
	child = spawn(
		process.execPath,
		[
			// Leaves room for the site itself on a server with 256 MB.
			'--max-old-space-size=64',
			'--env-file-if-exists=.env',
			'scripts/render-static.js',
			'--s3'
		],
		{ stdio: ['inherit', 'inherit', 'inherit', 'ipc'], timeout: TIME_LIMIT }
	);
	child.on('message', (progress) => (state.progress = progress as PublishState['progress']));
	const [code] = await once(child, 'exit');
	if (child.killed) throw new Error('The renderer was stopped, since it took too long.');
	if (code !== 0) throw new Error(`The renderer exited with ${code}.`);
}
