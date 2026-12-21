import type { Migration, MigrationContext } from '#lib/server/migrations.js';

// Videos can play with sound. Existing ones keep looping silently.
export default {
	up({ update }: MigrationContext) {
		update('video', (node) => {
			node.play_with_sound = false;
		});
	}
} satisfies Migration;
