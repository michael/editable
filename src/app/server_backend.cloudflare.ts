import type { Backend } from '#lib/server/backend.js';
import {
	durable_object_backend,
	type DurableObjectStorage
} from '#lib/server/backends/durable_object_backend.js';
import { durable_object_transfer } from '#lib/server/backends/durable_object_transfer.js';
import { migrate } from './migrations.js';

/** What this file shares with scripts/cloudflare-worker.js, which is not part of the bundle. */
const shared = globalThis as unknown as {
	site_storage: DurableObjectStorage;
	site_transfer: ReturnType<typeof durable_object_transfer>;
	site_migrate: () => Promise<void>;
};

/** Replaces server_backend.ts in the Cloudflare build: the site lives in the Durable Object, not in a folder. */
export function backend_for(_data_dir: string): Backend {
	const get_storage = () => shared.site_storage;
	const backend = durable_object_backend(get_storage);
	shared.site_migrate = () => migrate(backend);
	shared.site_transfer = durable_object_transfer(get_storage, backend, shared.site_migrate);
	return backend;
}
