import { start_publishing } from './server_publish.js';
import type { PublishState } from './server_publisher.js';

/** Set by scripts/cloudflare-worker.js, which publishes to the bucket bound as PUBLISHED. */
const shared = globalThis as unknown as {
	site_publish_state: PublishState;
	site_publish?: (origin: string) => Promise<void>;
	site_start_publishing: () => void;
};

/** The Worker starts over with it when a restart cut a publish off. */
shared.site_start_publishing = () => start_publishing();

export const publish_state = () => shared.site_publish_state;
export const has_bucket = () => !!shared.site_publish;
/** The Worker looks at `stopped` before each page and file. */
export const stop_static_site = () => {};
export const write_static_site = (origin: string) => shared.site_publish!(origin);
