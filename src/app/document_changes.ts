import { collect_node_ids_in_order } from '#lib/document_graph.js';
import { document_schema } from '#app/document_schema.js';
import type { Document } from 'svedit';

// Compares nodes regardless of key order, which a stored and reloaded document need not keep.
const stable_json = (value: unknown) =>
	JSON.stringify(value, (_key, item) =>
		item && typeof item === 'object' && !Array.isArray(item)
			? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
			: item
	);

/** Each document a page combines, its own and its shared banner, nav, and footer, by its nodes. */
function split(doc: Document): Map<string, string> {
	const root = doc.nodes[doc.document_id];
	const shared = [root?.banner, root?.nav, root?.footer].filter(
		(id): id is string => typeof id === 'string'
	);
	return new Map(
		[doc.document_id, ...shared].map((id) => [
			id,
			stable_json(
				collect_node_ids_in_order(
					id,
					doc.nodes,
					document_schema,
					id === doc.document_id ? new Set(shared) : undefined
				).map((node_id) => doc.nodes[node_id])
			)
		])
	);
}

/** The documents of a page that an edit changed, compared with the page as loaded. */
export function changed_documents(loaded: Document, edited: Document): string[] {
	const before = split(loaded);
	return [...split(edited)].filter(([id, nodes]) => before.get(id) !== nodes).map(([id]) => id);
}
