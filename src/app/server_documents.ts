import { error as http_error } from '@sveltejs/kit';
import slugify from 'slugify';
import { validate_document } from 'svedit';
import type { Attachment, DocumentNode, NodeSchema, PropertyDefinition } from 'svedit';
import { backend } from '#app/services.js';
import {
	asset_refs_of,
	delete_orphaned_assets,
	referenced_asset_ids
} from './server_asset_refs.js';
import { document_schema } from '#app/document_schema.js';
import { collect_node_ids_in_order, get_attached_ranges } from '#lib/document_graph.js';
import { snapshot_if_stale } from '#lib/server/db_snapshot.js';
import { clean_translations } from './server_translations.js';
import { publish_state } from '#app/server_publisher.js';
import { assert_safe_hrefs, parse_internal_page_href, resolve_hrefs } from './document_links.js';
import { RESERVED_ROUTE_SLUGS } from './config.js';
import { site } from './server_site.js';
import { ConflictError, type SlugRecord } from '#lib/server/backend.js';
import { is_reserved_language_slug } from './languages.js';
import { is_reserved_markdown_slug } from '#app/markdown/registry.js';
import { translation_payloads } from '#lib/asset_references.js';
import {
	is_anchor_name,
	rename_anchors_in_links,
	rename_translation_nodes,
	type AnchorRename
} from './anchor_renames.js';
import type { TranslationMap } from './translations.js';

export type DocumentData = {
	document_id: string;
	nodes: Record<string, DocumentNode>;
};

/** Page properties that reference shared documents, named after their document type. */
export const shared_document_types = ['banner', 'nav', 'footer'] as const;

export class InvalidDocumentError extends Error {}

export class VersionConflictError extends Error {
	constructor() {
		super('The page or its shared banner, navigation, or footer changed since it was loaded.');
	}
}

/**
 * Collect all node ids reachable from a root node by walking node/node_array
 * properties and mark/annotation references.
 */
function collect_node_ids(
	root_id: string,
	nodes: Record<string, DocumentNode>,
	exclude_roots?: Set<string>
): Set<string> {
	return new Set(collect_node_ids_in_order(root_id, nodes, document_schema, exclude_roots));
}

export function extract_document(
	document_id: string,
	node_ids: Set<string>,
	all_nodes: Record<string, DocumentNode>
): DocumentData {
	const nodes: Record<string, DocumentNode> = {};
	for (const id of node_ids) {
		if (all_nodes[id]) {
			nodes[id] = all_nodes[id];
		}
	}
	return { document_id, nodes };
}

export async function get_optional_doc_from_db(document_id: string): Promise<DocumentData | null> {
	return (await backend.get_document(document_id))?.data ?? null;
}

export async function get_doc_from_db(document_id: string): Promise<DocumentData> {
	const doc = await get_optional_doc_from_db(document_id);
	if (!doc) {
		throw new Error(`Document not found: ${document_id}`);
	}
	return doc;
}

export function get_home_page_id_from_db(): Promise<string | null> {
	return backend.get_setting('home_page_id');
}

/** The page at a slug, addressing the home page as `/`, as the page browser and `page_href` do. */
export async function resolve_page(slug: string) {
	if (slug === '/') {
		// The home page has no slug row by invariant.
		const document_id = await get_home_page_id_from_db();
		return document_id ? { document_id, slug: null, redirect_to_slug: null } : null;
	}
	const resolved = await backend.resolve_slug(slug);
	if (!resolved) return null;
	return {
		document_id: resolved.document_id,
		slug: resolved.active_slug,
		redirect_to_slug: resolved.is_active ? null : resolved.active_slug
	};
}

/** The site's banner, nav, and footer documents, with links resolved for the site. */
export async function get_shared_documents() {
	const home_page_id = await get_home_page_id_from_db();
	if (!home_page_id) throw new Error('Home page is not configured');

	const home_page_node = (await get_doc_from_db(home_page_id)).nodes[home_page_id];
	const [banner_document, nav_document, footer_document] = await Promise.all(
		shared_document_types.map(async (type) => {
			const shared_id = home_page_node?.[type];
			if (typeof shared_id !== 'string')
				throw new Error(`Home page ${type} document is not configured`);
			return resolve_hrefs(await get_doc_from_db(shared_id), site);
		})
	);
	return { banner_document, nav_document, footer_document };
}

export async function is_home_page_document_id(document_id: string): Promise<boolean> {
	return (await get_home_page_id_from_db()) === document_id;
}

/** Besides the routes, static builds need index.html for the home page and 404.html for unknown URLs. */
export function is_reserved_route_slug(slug: string) {
	return RESERVED_ROUTE_SLUGS.has(slug) || slug === 'index' || slug === '404';
}

/**
 * The slug made from base (a requested slug or a page title), suffixed when
 * it is reserved or leads to another page.
 */
export async function free_slug(document_id: string, base: string): Promise<string> {
	const base_slug = slugify(base, { lower: true, strict: true, trim: true }) || document_id;

	let slug = base_slug;
	let suffix = 2;
	while (
		((await backend.resolve_slug(slug))?.document_id ?? document_id) !== document_id ||
		is_reserved_route_slug(slug) ||
		is_reserved_markdown_slug(slug) ||
		is_reserved_language_slug(slug, site.languages)
	) {
		slug = `${base_slug}-${suffix}`;
		suffix += 1;
	}
	return slug;
}

/** A new page's first active slug. */
async function new_page_slug(document_id: string, base: string): Promise<SlugRecord> {
	const slug = await free_slug(document_id, base);
	return { slug, document_id, is_active: true, created_at: new Date().toISOString() };
}

/** Every slug, active or a redirect, and the document it leads to. */
export async function slug_targets(): Promise<Map<string, string>> {
	return new Map((await backend.list_slugs()).map((record) => [record.slug, record.document_id]));
}

/** The pages a document links to, in document order, given where each slug leads. */
export function document_refs_of(document: DocumentData, slugs: Map<string, string>) {
	const { document_id, nodes } = document;
	const target_ids: string[] = [];

	function add_ref(href: unknown) {
		if (typeof href !== 'string') return;
		const parsed = parse_internal_page_href(href, site.languages);
		const target_id = parsed && slugs.get(parsed.slug);
		if (target_id && target_id !== document_id && !target_ids.includes(target_id))
			target_ids.push(target_id);
	}

	for (const node_id of collect_node_ids(document_id, nodes)) {
		const node = nodes[node_id];
		if (!node) continue;
		add_ref(node.href);
		const type_schema: NodeSchema | undefined = document_schema[node.type];
		if (!type_schema) continue;
		for (const [prop_name, prop_def] of Object.entries<PropertyDefinition>(
			type_schema.properties
		)) {
			if (prop_def.type !== 'text') continue;
			for (const range of get_attached_ranges(node[prop_name])) {
				const range_node = range?.node_id ? nodes[range.node_id] : null;
				if (range_node?.type === 'link') add_ref(range_node.href);
			}
		}
	}
	return { document_id, target_ids };
}

/** The shared documents (banner, nav, footer) a page refers to; none for a shared document. */
function shared_ids_of(doc: DocumentData): string[] {
	const root = doc.nodes[doc.document_id];
	return shared_document_types
		.map((type) => root?.[type])
		.filter((id): id is string => typeof id === 'string');
}

/** Stitch the shared documents (banner, nav, footer) into a page document. */
export async function combine_page_document(page_doc: DocumentData): Promise<DocumentData> {
	const shared = await Promise.all(shared_ids_of(page_doc).map(get_doc_from_db));
	return {
		document_id: page_doc.document_id,
		nodes: Object.assign({}, page_doc.nodes, ...shared.map((doc) => doc.nodes))
	};
}

export async function get_combined_document(document_id: string): Promise<DocumentData> {
	return combine_page_document(await get_doc_from_db(document_id));
}

/** Called right before content is written, so that a publish shows the site as it was when it started. */
export function assert_not_publishing() {
	if (publish_state().running)
		http_error(423, 'The site is being published. You can make changes again once it is done.');
}

/**
 * Run a write and then remove asset files no longer referenced by any
 * document. A cleanup failure must not fail the request.
 *
 * Assets that lost their last reference in the write get their orphan clock
 * started via touch_asset, so the grace period runs from dereferencing — not
 * from upload.
 */
export async function with_asset_cleanup<T>(write: () => Promise<T>): Promise<T> {
	const refs_before = await referenced_asset_ids();
	const result = await write();

	try {
		const refs_after = await referenced_asset_ids();

		for (const asset_id of refs_before) {
			if (!refs_after.has(asset_id)) {
				await backend.touch_asset(asset_id);
			}
		}

		await delete_orphaned_assets(refs_after);
	} catch (err) {
		console.error('Orphaned asset cleanup failed:', err);
	}

	return result;
}

/**
 * Throw if any node is referenced by more than one field, array entry, or
 * mark/annotation range. Page references to shared documents are separate
 * document roots and do not count as ownership.
 */
function validate_single_ownership(document_id: string, nodes: Record<string, DocumentNode>) {
	const page_node = nodes[document_id];
	const roots = [document_id, ...shared_document_types.map((type) => page_node[type])].filter(
		(id): id is string => typeof id === 'string'
	);
	const owners = new Map<string, string>(roots.map((id) => [id, `document root ${id}`]));
	const visited = new Set<string>();
	const stack = [...roots];

	while (stack.length) {
		const id = stack.pop();
		if (!id || visited.has(id)) continue;
		visited.add(id);

		const node = nodes[id];
		const type_schema: NodeSchema | undefined = node ? document_schema[node.type] : undefined;
		if (!type_schema) continue;

		for (const [prop_name, prop_def] of Object.entries<PropertyDefinition>(
			type_schema.properties
		)) {
			if (id === document_id && (shared_document_types as readonly string[]).includes(prop_name))
				continue;

			const value = node[prop_name];
			const range_ids = (ranges: Attachment[]) =>
				ranges.flatMap((range) => (range.node_id ? [range.node_id] : []));
			const target_ids: string[] = [];
			if (prop_def.type === 'node' && typeof value === 'string') target_ids.push(value);
			if (prop_def.type === 'node_array' && value)
				target_ids.push(...value.nodes, ...range_ids(get_attached_ranges(value)));
			if (prop_def.type === 'text' && value)
				target_ids.push(...range_ids(get_attached_ranges(value)));

			for (const target_id of target_ids) {
				const prior_owner = owners.get(target_id);
				if (prior_owner) {
					throw new Error(
						`Node ${target_id} has multiple owners: ${prior_owner} and ${id}.${prop_name}.`
					);
				}
				owners.set(target_id, `${id}.${prop_name}`);
				stack.push(target_id);
			}
		}
	}
}

/** Compare node contents, ignoring the order nodes are stored in. */
function has_same_nodes(a: DocumentData, b: DocumentData): boolean {
	const ids = Object.keys(a.nodes);
	return (
		ids.length === Object.keys(b.nodes).length &&
		ids.every((id) => JSON.stringify(a.nodes[id]) === JSON.stringify(b.nodes[id]))
	);
}

/** A page's version together with its shared documents'. */
const version_of = (versions: (string | undefined)[]) => versions.join('.');

/** The version of each document as stored: a page's, then its shared (banner, nav, footer) documents'. */
export async function get_document_versions(
	document_id: string
): Promise<Record<string, string> | null> {
	const page = await backend.get_document(document_id);
	if (!page) return null;
	const shared = await Promise.all(shared_ids_of(page.data).map((id) => backend.get_document(id)));
	return Object.fromEntries(
		[page, ...shared].flatMap((record) => (record ? [[record.document_id, record.version]] : []))
	);
}

/**
 * The version of a document as stored, and for a page also of its shared
 * (banner, nav, footer) documents. It changes whenever any of them is written.
 */
export async function get_document_version(document_id: string): Promise<string | null> {
	const versions = await get_document_versions(document_id);
	return versions && version_of(Object.values(versions));
}

/**
 * The documents and translations outside a save whose links to the page's renamed blocks
 * change, and the change to make to the translations inside it. Links reach the page through
 * any of its slugs, or through `/` when it is the home page.
 */
async function anchor_link_rewrites(
	page_id: string,
	renames: AnchorRename[],
	saved_ids: string[],
	changed_ids: string[]
) {
	const [slugs, home_page_id, documents, translations] = await Promise.all([
		backend.list_slugs(),
		get_home_page_id_from_db(),
		backend.list_documents(),
		backend.list_translations()
	]);
	const page = {
		slugs: new Set(
			slugs.filter((record) => record.document_id === page_id).map(({ slug }) => slug)
		),
		is_home: home_page_id === page_id
	};
	const languages = [...new Set([...site.languages, ...translations.map((row) => row.language)])];
	const update = (map: TranslationMap) => {
		let changed = false;
		for (const payload of translation_payloads(map))
			changed = rename_anchors_in_links(payload.nodes ?? {}, renames, page, languages) || changed;
		return changed;
	};
	return {
		update,
		documents: documents.flatMap((record) => {
			if (saved_ids.includes(record.document_id)) return [];
			const data = structuredClone(record.data);
			return rename_anchors_in_links(data.nodes, renames, page, languages)
				? [{ ...record, data }]
				: [];
		}),
		// The translations of documents the save cleans get the same change there.
		translations: translations.flatMap((row) => {
			if (changed_ids.includes(row.document_id)) return [];
			let map: TranslationMap;
			try {
				map = JSON.parse(row.value);
			} catch {
				return []; // A malformed translation is replaced on its document's next save.
			}
			return update(map) ? [{ ...row, value: JSON.stringify(map) }] : [];
		})
	};
}

/**
 * Validate a document graph and store it: a page, which the editor sends
 * combined with its shared (banner, nav, footer) documents and which is split
 * back into them, or a shared document on its own. Only new or changed
 * documents are written, so saving one page does not touch unchanged shared
 * documents. When expected_version is given, the save is rejected if the
 * stored documents moved on. An editor's save gives edit instead: the versions
 * it loaded and the documents it changed. A document saved elsewhere since is
 * left as saved there, and the save is rejected if the edit changed it too. A new page gets its first slug from slug_base.
 * Blocks of the page given new ids, its anchor_renames, keep their translations,
 * and links to them from other documents and from translations follow them.
 */
export async function persist_document(
	document_id: string,
	nodes: Record<string, DocumentNode>,
	{
		expected_version,
		edit,
		slug_base,
		anchor_renames = []
	}: {
		expected_version?: string;
		edit?: { loaded_versions: Record<string, string>; changed: string[] };
		slug_base?: string;
		anchor_renames?: AnchorRename[];
	} = {}
): Promise<{ doc: DocumentData; version: string }> {
	const root_type: string | undefined = nodes[document_id]?.type;
	if (root_type !== 'page' && !(shared_document_types as readonly string[]).includes(root_type!)) {
		throw new InvalidDocumentError(
			`Root node must be a page, banner, nav, or footer: ${document_id}`
		);
	}

	// Enforce document invariants at the write boundary — a malformed graph
	// must never be persisted, since it would break rendering for visitors.
	try {
		validate_document({ document_id, nodes }, document_schema);
		validate_single_ownership(document_id, nodes);
		assert_safe_hrefs(nodes);
	} catch (err) {
		throw new InvalidDocumentError(
			`Invalid document: ${err instanceof Error ? err.message : String(err)}`,
			{ cause: err }
		);
	}

	// validate_document guarantees a page's shared references resolve to existing nodes.
	const shared_ids = shared_ids_of({ document_id, nodes });
	const exclude_roots = new Set(shared_ids);
	const documents = [document_id, ...shared_ids].map((id) => ({
		document_id: id,
		type: nodes[id].type,
		doc: extract_document(id, collect_node_ids(id, nodes, exclude_roots), nodes)
	}));
	const doc = documents[0].doc;

	const records = await Promise.all(
		documents.map(({ document_id }) => backend.get_document(document_id))
	);
	// Saved elsewhere since the edit loaded it, which includes a page deleted meanwhile.
	const moved = records.map(
		(record, index) =>
			!!edit &&
			(record?.version ?? null) !== (edit.loaded_versions[documents[index].document_id] ?? null)
	);
	const in_save = (index: number) => !moved[index];
	for (const [index, record] of records.entries())
		if (record && record.type !== documents[index].type)
			throw new InvalidDocumentError(
				`Document ${record.document_id} is a ${record.type}, not a ${documents[index].type}.`
			);
	if (
		expected_version !== undefined &&
		version_of(records.map((record) => record?.version)) !== expected_version
	)
		throw new VersionConflictError();
	if (
		edit &&
		(moved[0] ||
			documents.some(
				({ document_id }, index) => moved[index] && edit.changed.includes(document_id)
			))
	)
		throw new VersionConflictError();

	const changed = documents
		.map((document, index) => ({ ...document, record: records[index] }))
		.filter(
			({ record, doc }, index) => in_save(index) && (!record || !has_same_nodes(record.data, doc))
		);
	const [slugs, translations, first_slug] = await Promise.all([
		slug_targets(),
		backend.list_translations({ document_ids: changed.map((document) => document.document_id) }),
		slug_base && !records[0] ? new_page_slug(document_id, slug_base) : null
	]);
	if (first_slug) slugs.set(first_slug.slug, document_id);

	// Only the renames this save completes: the new id is a block of the page itself, not of its
	// shared documents, and the old one is gone.
	const renames =
		root_type === 'page' && records[0]
			? anchor_renames.filter(({ from, to }) => is_anchor_name(to) && doc.nodes[to] && !nodes[from])
			: [];
	const anchor_links = renames.length
		? await anchor_link_rewrites(
				document_id,
				renames,
				documents.filter((_, index) => in_save(index)).map((document) => document.document_id),
				changed.map((document) => document.document_id)
			)
		: null;

	const now = new Date().toISOString();
	const cleaned = changed.map((document) =>
		clean_translations(
			document.doc,
			translations.filter((row) => row.document_id === document.document_id),
			anchor_links
				? (map) => {
						if (document.document_id === document_id) rename_translation_nodes(map, renames);
						anchor_links.update(map);
					}
				: undefined
		)
	);

	const rewritten = cleaned.flatMap((result) => [...result.put, ...result.delete]);
	const written = await with_asset_cleanup(() => {
		assert_not_publishing();
		return backend.save_documents({
			expect: {
				documents: Object.fromEntries([
					...documents.flatMap((document, index) =>
						in_save(index) ? [[document.document_id, records[index]?.version ?? null]] : []
					),
					...(anchor_links?.documents ?? []).map(({ document_id, version }) => [
						document_id,
						version
					])
				]),
				// The translations tidied here, as read, so a translation saved meanwhile is not lost.
				translations: [
					...rewritten.map(({ document_id, language }) => ({
						document_id,
						language,
						version: translations.find(
							(row) => row.document_id === document_id && row.language === language
						)!.version
					})),
					...(anchor_links?.translations ?? []).map(({ document_id, language, version }) => ({
						document_id,
						language,
						version
					}))
				]
			},
			documents: [
				...changed.map(({ document_id, type, doc, record }) => ({
					document_id,
					type,
					data: doc,
					// A document keeps its created_at; only new ones get stamped now.
					created_at: record?.created_at ?? now,
					updated_at: now
				})),
				// Links that follow a renamed block are not a content change, so updated_at stays.
				...(anchor_links?.documents ?? []).map(({ version: _, ...record }) => record)
			],
			document_refs: changed.map(({ doc }) => document_refs_of(doc, slugs)),
			asset_refs: changed.map(({ doc }, index) => asset_refs_of(doc, cleaned[index].kept)),
			translations: {
				put: [
					...cleaned.flatMap((result) => result.put),
					...(anchor_links?.translations ?? []).map(({ version: _, ...row }) => row)
				],
				delete: cleaned.flatMap((result) => result.delete)
			},
			slugs: first_slug ? [first_slug] : []
		});
	}).catch((error) => {
		throw error instanceof ConflictError ? new VersionConflictError() : error;
	});

	// Fire-and-forget: write-driven trigger for the daily full-database
	// safety snapshot (never throws, never blocks the save).
	void snapshot_if_stale();

	return {
		doc,
		version: version_of(
			documents.map(({ document_id }, index) => written[document_id] ?? records[index]?.version)
		)
	};
}
