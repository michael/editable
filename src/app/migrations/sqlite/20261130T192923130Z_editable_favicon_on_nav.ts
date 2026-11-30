import type { Migration, MigrationContext } from '#lib/server/migrations.js';
import type { SqliteStorage } from '#lib/server/backends/sqlite_backend.js';
import { MEDIA_DEFAULTS } from '#app/document_schema.js';
import nanoid from '#app/nanoid.js';

// The favicon moves from the home page's image to an image of its own on the nav: each nav gets a
// copy, so the site keeps its favicon. The home page's image is the preview shown when the page is
// shared now, and the favicon, usually a square logo, makes a poor one, so it is cleared: the home
// page shows an image from the page until one is chosen.
export default {
	up({ db, documents }: MigrationContext<SqliteStorage>) {
		const setting = db.prepare("SELECT value FROM site_settings WHERE key = 'home_page_id'").get();
		const home = documents.find((record) => record.document_id === setting?.value)?.data;
		const home_image = home?.nodes[home.nodes[home.document_id]?.image];
		const favicon = home_image?.type === 'image' ? { ...home_image } : MEDIA_DEFAULTS;

		for (const { type, data } of documents) {
			const nav = data.nodes[data.document_id];
			if (type !== 'nav' || nav.favicon) continue;
			const id = nanoid();
			data.nodes[id] = { ...favicon, id, type: 'image' };
			nav.favicon = id;
		}

		if (home_image?.type === 'image') Object.assign(home_image, MEDIA_DEFAULTS);
	}
} satisfies Migration;
