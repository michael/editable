// The site as the files of src/app/default_site, the format default_site.ts
// reads, so the default site can be edited in the editor and written back.
// Values equal to their default and ids are left out, so the files change
// only where the content did; ids that links lead to, as in /blocks#layouts,
// are kept.

import { fill_node_defaults, type Document, type DocumentNode } from 'svedit';
import { serialize_edf } from '#lib/edf.js';
import { document_schema } from '#app/document_schema.js';
import { backend } from '#app/services.js';
import { collect_asset_ids } from '#lib/asset_references.js';
import { collect_node_ids_in_order } from '#lib/document_graph.js';

/** A node without the properties a new node of its type gets anyway. */
function without_defaults(node: DocumentNode): DocumentNode {
	const blank = fill_node_defaults({ id: node.id, type: node.type }, document_schema);
	const inline = document_schema[node.type]?.kind === 'text';
	return Object.fromEntries(
		Object.entries(node).filter(
			([name, value]) =>
				name === 'id' ||
				name === 'type' ||
				(name === 'content' && inline) ||
				JSON.stringify(value) !== JSON.stringify(blank[name])
		)
	) as DocumentNode;
}

/** The block ids that links within the site lead to, as in `/blocks#layouts`. */
function link_targets(documents: Document[]) {
	const ids = new Set<string>();
	for (const { nodes } of documents)
		for (const { href } of Object.values(nodes))
			if (typeof href === 'string' && /^[/#]/.test(href) && href.includes('#'))
				ids.add(href.slice(href.indexOf('#') + 1));
	return ids;
}

/** A document as EDF with its root id, renamed to `root_id`, and the ids links lead to. */
function to_edf({ document_id, nodes }: Document, root_id: string, targets: Set<string>) {
	const slim: Document['nodes'] = {};
	for (const node of Object.values(nodes)) {
		const id = node.id === document_id ? root_id : node.id;
		slim[id] = without_defaults({ ...node, id });
	}
	return serialize_edf({ document_id: root_id, nodes: slim }, document_schema, {
		ids: [root_id, ...targets]
	});
}

/**
 * A page as the file src/app/page_templates/<name>.edf: its own content, with its root id
 * renamed to `name` and without the shared banner, nav, and footer, which new pages get anyway.
 */
export async function export_page_template(document_id: string, name: string) {
	const record = await backend.get_document(document_id);
	const page = record?.data.nodes[document_id];
	if (page?.type !== 'page') throw new Error('Only pages can be templates.');
	const root = { ...page };
	for (const type of ['banner', 'nav', 'footer']) delete root[type];
	const all = { ...record!.data.nodes, [document_id]: root };
	const nodes: Document['nodes'] = {};
	for (const id of collect_node_ids_in_order(document_id, all, document_schema))
		nodes[id] = all[id];
	if (collect_asset_ids([{ nodes }]).size)
		throw new Error(
			'Templates cannot use uploaded images or videos: a new site would not have them. Remove them and export again.'
		);
	return to_edf({ document_id, nodes }, name, new Set());
}

/** Every file of the default site by name, such as `nav.edf` and `about.edf`. */
export async function export_default_site() {
	const home_page_id = await backend.get_setting('home_page_id');
	const pages = await backend.list_documents('page');
	const home = pages.find((record) => record.document_id === home_page_id);
	if (!home) throw new Error('The home page is not configured.');
	const slugs = new Map(
		(await backend.list_slugs())
			.filter((record) => record.is_active)
			.map((record) => [record.document_id, record.slug])
	);

	// Each file by name, with the id its root gets there.
	const documents: [string, Document, string][] = [];
	for (const type of ['banner', 'nav', 'footer']) {
		const record = await backend.get_document(home.data.nodes[home_page_id!][type]);
		if (!record) throw new Error(`The ${type} document is missing.`);
		documents.push([type, record.data, record.document_id]);
	}
	for (const record of pages) {
		const name = record === home ? 'index' : slugs.get(record.document_id);
		if (!name) throw new Error(`Page ${record.document_id} has no URL.`);
		documents.push([name, record.data, name]);
	}
	const targets = link_targets(documents.map(([, document]) => document));
	return new Map(
		documents.map(([name, document, root_id]) => [
			`${name}.edf`,
			to_edf(document, root_id, targets)
		])
	);
}
