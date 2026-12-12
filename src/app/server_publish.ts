import { spawn } from 'node:child_process';
import { getRequestEvent } from '$app/server';
import {
	PUBLISH_ACCESS_KEY_ID,
	PUBLISH_BUCKET_NAME,
	PUBLISH_ENDPOINT_URL_S3,
	PUBLISH_ORIGIN,
	PUBLISH_REGION,
	PUBLISH_SECRET_ACCESS_KEY
} from '$app/env/private';
import { backend } from '#app/services.js';

// Publishing renders the site in a process of its own, with the server built for it, and uploads
// what changed since the last time to the bucket (see scripts/render-static.js).

const is_configured = () =>
	PUBLISH_ORIGIN &&
	PUBLISH_BUCKET_NAME &&
	(PUBLISH_ENDPOINT_URL_S3 || PUBLISH_REGION) &&
	PUBLISH_ACCESS_KEY_ID &&
	PUBLISH_SECRET_ACCESS_KEY;

/** Where the Publish button publishes to, or null when the deployment has no bucket for it. */
export function publish_origin(): string | null {
	// A host serving several sites has no bucket for each.
	return is_configured() && !getRequestEvent().locals.site ? PUBLISH_ORIGIN! : null;
}

let running = false;
let failed = false;

export async function publish_status() {
	return { running, failed, published_at: await backend.get_setting('published_at') };
}

/** Start publishing, unless it is under way. It outlasts the request, since a first upload is long. */
export function start_publishing() {
	if (running) return;
	running = true;
	failed = false;
	const started_at = new Date().toISOString();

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
		{ stdio: 'inherit' }
	);
	const finish = async (succeeded: boolean) => {
		try {
			if (succeeded)
				await backend.save_documents({ settings: [{ key: 'published_at', value: started_at }] });
		} catch (err) {
			console.error('Recording the publication failed:', err);
			succeeded = false;
		}
		failed = !succeeded;
		running = false;
	};
	child.once('error', (err) => {
		console.error('Publishing failed to start:', err);
		void finish(false);
	});
	child.once('exit', (code) => void finish(code === 0));
}
