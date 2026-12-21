import type { Migration, MigrationContext } from '#lib/server/migrations.js';

// Videos can show controls and play with sound. Existing ones keep looping silently.
export default {
	up({ update }: MigrationContext) {
		update('video', (node) => {
			node.show_controls = false;
		});
	}
} satisfies Migration;
