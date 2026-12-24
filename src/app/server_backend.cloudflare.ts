import type { Backend } from '#lib/server/backend.js';
import {
	durable_object_backend,
	type DurableObjectStorage
} from '#lib/server/backends/durable_object_backend.js';

/** Replaces server_backend.ts in the Cloudflare build: the site lives in the Durable Object, not in a folder. */
export function backend_for(_data_dir: string): Backend {
	// Set by scripts/cloudflare-worker.js.
	return durable_object_backend(
		() => (globalThis as unknown as { site_storage: DurableObjectStorage }).site_storage
	);
}
