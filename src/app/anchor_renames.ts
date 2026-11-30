import type { DocumentNode } from 'svedit';
import { parse_internal_page_href } from './document_links.js';
import { language_path } from './languages.js';
import type { TranslationMap } from './translations.js';

/**
 * Blocks are linked by their node id, as in `/about#main-space`. A generated id works, but a name
 * makes a link that people can read. A name is lowercase letters, digits, and single dashes,
 * starting with a letter; any other id was generated.
 */
const ANCHOR_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function is_anchor_name(id: string) {
	return ANCHOR_NAME.test(id);
}

/** A block given a new id, which is its anchor in links such as `/about#main-space`. */
export type AnchorRename = { from: string; to: string };

/** Adds a rename to earlier ones, so renaming a block twice still leads its first links to the last. */
export function add_anchor_rename(renames: AnchorRename[], rename: AnchorRename) {
	const chained = renames.map((earlier) =>
		earlier.to === rename.from ? { ...earlier, to: rename.to } : earlier
	);
	return [...chained, rename].filter(({ from, to }) => from !== to);
}

/** The href with its fragment renamed, when the fragment is one of the renamed anchors. */
export function rename_anchor(href: string, renames: AnchorRename[]) {
	const hash = href.indexOf('#');
	if (hash === -1) return href;
	const rename = renames.find(({ from }) => from === href.slice(hash + 1));
	return rename ? href.slice(0, hash + 1) + rename.to : href;
}

/**
 * Renames the anchors in the stored links of `nodes` that lead to a page, through any of its
 * `slugs`, or through `/` when it is the home page. Returns whether any link changed.
 */
export function rename_anchors_in_links(
	nodes: Record<string, DocumentNode>,
	renames: AnchorRename[],
	page: { slugs: Set<string>; is_home: boolean },
	languages: string[]
) {
	let changed = false;
	for (const node of Object.values(nodes)) {
		const href = node?.href;
		if (typeof href !== 'string' || !links_to_page(href, page, languages)) continue;
		const renamed = rename_anchor(href, renames);
		if (renamed !== href) {
			node.href = renamed;
			changed = true;
		}
	}
	return changed;
}

function links_to_page(
	href: string,
	page: { slugs: Set<string>; is_home: boolean },
	languages: string[]
) {
	const parsed = parse_internal_page_href(href, languages);
	if (parsed) return page.slugs.has(parsed.slug);
	if (!page.is_home || !href.startsWith('/') || href.startsWith('//')) return false;
	return language_path(href.split(/[?#]/, 1)[0], languages).pathname === '/';
}

/** Moves the translations of each renamed node to its new id. */
export function rename_translation_nodes(map: TranslationMap, renames: AnchorRename[]) {
	for (const { from, to } of renames) {
		if (!map[from]) continue;
		map[to] = map[from];
		delete map[from];
	}
}
