import type { PublishState } from './server_publisher.js';

/** Set by scripts/cloudflare-worker.js, which publishes to the bucket bound as PUBLISHED. */
const shared = globalThis as unknown as {
	site_publish_state: PublishState;
	site_publish?: (origin: string) => Promise<void>;
};

export const publish_state = () => shared.site_publish_state;
export const has_bucket = () => !!shared.site_publish;
export const write_static_site = (origin: string) => shared.site_publish!(origin);
