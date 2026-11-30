import type { Migration, MigrationContext } from '#lib/server/migrations.js';
import type { SqliteStorage } from '#lib/server/backends/sqlite_backend.js';
import { MEDIA_DEFAULTS } from '#app/document_schema.js';
import nanoid from '#app/nanoid.js';

// The favicon moves from the home page's image, which becomes the home page's social preview
// image, to an image of its own on the nav. Each nav gets a copy of that image, so the site keeps
// its favicon.
export default {
	up({ db, documents }: MigrationContext<SqliteStorage>) {
		const setting = db.prepare("SELECT value FROM site_settings WHERE key = 'home_page_id'").get();
		const home = documents.find((record) => record.document_id === setting?.value)?.data;
		const home_image = home?.nodes[home.nodes[home.document_id]?.image];

		for (const { type, data } of documents) {
			const nav = data.nodes[data.document_id];
			if (type !== 'nav' || nav.favicon) continue;
			const id = nanoid();
			const image = home_image?.type === 'image' ? home_image : MEDIA_DEFAULTS;
			data.nodes[id] = { ...image, id, type: 'image' };
			nav.favicon = id;
		}
	}
} satisfies Migration;
