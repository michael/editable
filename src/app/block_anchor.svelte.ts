import type { DocumentPath } from 'svedit';
import type { AppSession } from './session.js';
import { is_anchor_name, rename_anchor, type AnchorRename } from './anchor_renames.js';

/** Why `name` can't be the anchor of block `id`, or an empty string when it can. */
export function anchor_name_error(session: AppSession, id: string, name: string) {
	if (!is_anchor_name(name)) {
		return 'Use lowercase letters, digits, and dashes, starting with a letter.';
	}
	// Shared documents such as the nav share the page, so their ids count too, as do other
	// elements with an id.
	if (name !== id && (session.get(name) || document.getElementById(name))) {
		return 'Something else on this page already uses this name.';
	}
	return '';
}

/**
 * A free anchor name made from the block's text: its own, such as an FAQ question or a caption, or
 * else its first heading, or else its first text, or else its type.
 */
export function suggest_anchor_name(session: AppSession, id: string) {
	let own = '';
	let heading = '';
	let text = '';
	// In document order, so the first heading and text are the ones a reader sees first.
	const visit = (node_id: string) => {
		const node = session.get(node_id);
		if (!node) return;
		for (const name of Object.keys(session.schema[node.type].properties)) {
			const type = session.inspect([node_id, name]).type;
			if (type === 'node_array') for (const child_id of node[name].nodes) visit(child_id);
			if (type !== 'text') continue;
			const content = node[name].content.trim();
			if (!content) continue;
			if (node_id === id) own ||= content;
			if (node.type.startsWith('heading')) heading ||= content;
			text ||= content;
		}
	};
	visit(id);
	const words = (own || heading || text)
		.normalize('NFD')
		.replace(/\p{Diacritic}/gu, '')
		.toLowerCase()
		// Letters that don't decompose into a base letter and a mark, as in Đure.
		.replace(/đ/g, 'd')
		.match(/[a-z0-9]+/g);
	let base = (words ?? []).slice(0, 5).join('-');
	// Without text, or with text starting with a digit, the block's type leads, as in figure-2.
	const type = session.get(id).type.replaceAll('_', '-');
	if (!/^[a-z]/.test(base)) base = base ? `${type}-${base}` : type;
	let name = base;
	for (let n = 2; anchor_name_error(session, id, name); n++) name = `${base}-${n}`;
	return name;
}

/**
 * Gives the block at `index` of the node array at `path` a new id, as one undoable change, and
 * leads the links to it on this page, and in its banner, nav, and footer, to the new id. The save
 * does the same for other pages. Svedit has no way to change an id, so a copy of the node takes
 * the old one's place, keeping its children.
 */
export function rename_block(
	session: AppSession,
	path: DocumentPath,
	index: number,
	rename: AnchorRename
) {
	const tr = session.tr;
	const node_array = $state.snapshot(tr.get(path));
	tr.create({ ...$state.snapshot(tr.get(rename.from)), id: rename.to });
	node_array.nodes[index] = rename.to;
	tr.set(path, node_array);
	for (const node of Object.values(tr.doc.nodes)) {
		const href = node.href;
		if (typeof href !== 'string' || !links_to_this_page(href)) continue;
		const renamed = rename_anchor(href, [rename]);
		if (renamed !== href) tr.set([node.id, 'href'], renamed);
	}
	// A plain copy of the path, since the selection gets cloned and a reactive array can't be.
	tr.set_selection({
		type: 'node',
		path: [...path],
		anchor_offset: index,
		focus_offset: index + 1
	});
	session.apply(tr);
}

/** Links in the editor are resolved for the site, so they compare with the page's own URL. */
function links_to_this_page(href: string) {
	const url = new URL(href, location.href);
	return url.origin === location.origin && url.pathname === location.pathname;
}
