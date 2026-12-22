import type { Migration, MigrationContext } from '#lib/server/migrations.js';
import nanoid from '#app/nanoid.js';

// Tabs hold content of their own now. The earlier ones were links to other pages, so they become a
// prose block with a group of buttons, which keep their labels, links, and ids.
export default {
	up({ documents }: MigrationContext) {
		for (const { data } of documents) {
			for (const node of Object.values(data.nodes)) {
				if (node.type === 'tab') {
					node.type = 'button';
					node.layout = 'secondary-small';
				} else if (node.type === 'tabs') {
					const id = nanoid();
					data.nodes[id] = { id, type: 'button_group', layout: 'tight', buttons: node.items };
					node.type = 'prose';
					node.layout = 'wide-left';
					node.body = { nodes: [id], marks: [], annotations: [] };
					delete node.items;
				}
			}
		}
	}
} satisfies Migration;
