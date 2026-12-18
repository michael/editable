import type { TranslationMap } from './translations.js';
import { translation_payloads } from '#lib/asset_references.js';
import { site } from './server_site.js';
import { normalize_href, normalize_hrefs, parse_internal_page_href } from './document_links.js';
import { language_path, is_reserved_language_slug } from './languages.js';
import { getRequestEvent, query, command } from '$app/server';
import { get_translation_revision, save_translated_document } from './server_translations.js';
import { check_in_editing } from './server_editing.js';
import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import slugify from 'slugify';
import { backend } from '#app/services.js';
import { ConflictError } from '#lib/server/backend.js';
import {
	InvalidDocumentError,
	VersionConflictError,
	combine_page_document,
	get_home_page_id_from_db,
	get_optional_doc_from_db,
	is_home_page_document_id,
	is_reserved_route_slug,
	persist_document,
	document_refs_of,
	free_slug,
	get_document_versions,
	with_asset_cleanup
} from '#app/server_documents.js';

import { build_page_browser_data } from '#app/page_browser_data.js';
import { snapshot_if_stale } from '#lib/server/db_snapshot.js';
import { is_reserved_markdown_slug } from '#app/markdown/registry.js';
import { extract_page_metadata } from '#app/page_metadata.js';
import type { PreviewMediaNode } from '#app/page_metadata.js';
import type { DocumentNode } from 'svedit';
import { require_editor } from '#lib/server/auth.js';
import { get_auth } from './server_auth.js';
import { count_connected_apps, revoke_all_grants } from '#app/server_oauth.js';
import {
	get_published_path,
	list_changes,
	publish_origin,
	publish_status,
	start_publishing
} from '#app/server_publish.js';

// Whatever the login dialog sends; Editable's own dialog sends the password.
const log_in_input_schema = v.record(v.string(), v.string());

function create_page_url_error_result(code: string, message: string) {
	return {
		ok: false as const,
		code,
		message
	};
}

export type InternalLinkPreview = {
	document_id: string;
	title: string;
	description: string | null;
	preview_media_node: PreviewMediaNode | null;
};

const save_page_input_schema = v.object({
	document_id: v.string(),
	nodes: v.record(v.string(), v.any()),
	create: v.optional(v.boolean()),
	language: v.optional(v.string()),
	// The versions of the page's documents the editor loaded, and those it changed.
	loaded_versions: v.record(v.string(), v.string()),
	changed: v.array(v.string()),
	// Blocks given new ids since the last save, whose links and translations follow them.
	anchor_renames: v.optional(v.array(v.object({ from: v.string(), to: v.string() }))),
	// A new URL for an existing page, checked before anything is saved.
	slug: v.optional(v.string())
});

const update_page_slug_input_schema = v.object({
	document_id: v.string(),
	slug: v.string()
});

const delete_page_input_schema = v.object({
	document_id: v.string()
});

export const log_in = command(log_in_input_schema, async (credentials) => {
	return get_auth().log_in(getRequestEvent(), credentials);
});

export const log_out = command(v.void(), async () => {
	await get_auth().log_out(getRequestEvent());
	return { ok: true };
});

/** How many apps are connected over MCP, for the editor's menu. */
export const get_connected_app_count = query(async () => {
	require_editor(getRequestEvent().locals);
	return count_connected_apps();
});

/** End every MCP connection; each app needs an editor's approval to connect again. */
export const disconnect_apps = command(v.void(), async () => {
	require_editor(getRequestEvent().locals);
	await revoke_all_grants();
});

/** Whether the site is being published, when it last was, and how much changed since. */
export const get_publish_status = query(async () => {
	require_editor(getRequestEvent().locals);
	return publish_status();
});

/** What was edited since the site was last published. */
export const get_publish_changes = query(async () => {
	require_editor(getRequestEvent().locals);
	return list_changes();
});

/** Where a page is on the live site, or null when it was not published yet. */
export const get_live_path = query(v.string(), async (document_id) => {
	require_editor(getRequestEvent().locals);
	return get_published_path(document_id);
});

/** Start publishing the site; get_publish_status tells when it is done. */
export const publish_site = command(v.void(), async () => {
	require_editor(getRequestEvent().locals);
	if (!publish_origin()) error(400, 'Publishing is not set up.');
	start_publishing();
	await get_publish_status().refresh();
});

/**
 * Return page browser data for the pages drawer.
 */
export const get_page_browser_data = query(v.string(), async (href) => {
	const event = getRequestEvent();
	require_editor(event.locals);
	const pathname = normalize_href(new URL(href).pathname, site);
	return build_page_browser_data(language_path(pathname, site.languages).pathname);
});

/**
 * Delete a page document and its related refs.
 */
export const delete_page = command(delete_page_input_schema, async ({ document_id }) => {
	require_editor(getRequestEvent().locals);

	const home_page_id = await get_home_page_id_from_db();

	if (!document_id) {
		error(400, 'Document id is required');
	}

	if (document_id === home_page_id) {
		error(400, 'The home page cannot be deleted');
	}

	const existing = await backend.get_document(document_id);
	if (!existing) {
		error(404, `Document not found: ${document_id}`);
	}
	if (existing.type !== 'page') {
		error(400, 'Only pages can be deleted; the banner, navigation, and footer are shared.');
	}

	await with_asset_cleanup(() => backend.delete_page(document_id));

	return {
		ok: true,
		document_id
	};
});

/**
 * Return a lightweight preview for a simple internal page href like `/some-slug`.
 */
export const get_internal_link_preview = query(v.string(), async (href) => {
	const parsed = parse_internal_page_href(normalize_href(href, site), site.languages);
	if (!parsed) {
		return null;
	}

	const resolved = await backend.resolve_slug(parsed.slug);
	if (!resolved) {
		return null;
	}

	const record = await backend.get_document(resolved.document_id);
	if (!record || record.type !== 'page') {
		return null;
	}

	const metadata = extract_page_metadata(record.data);

	const preview: InternalLinkPreview = {
		document_id: resolved.document_id,
		title: metadata.title || 'Untitled page',
		description: metadata.description,
		preview_media_node: metadata.preview_media_node
	};
	return preview;
});

/** Point a link at new_slug when it leads to the page through one of its slugs. */
function rewrite_internal_page_href(
	href: string,
	target_slugs: Set<string>,
	new_slug: string,
	link_languages: string[]
) {
	const parsed = parse_internal_page_href(href, link_languages);
	if (!parsed || !target_slugs.has(parsed.slug)) return href;
	return `${parsed.prefix}/${new_slug}${parsed.suffix}`;
}

function rewrite_internal_page_hrefs(
	nodes: Record<string, DocumentNode>,
	target_slugs: Set<string>,
	new_slug: string,
	link_languages: string[]
) {
	for (const node of Object.values(nodes)) {
		if (typeof node?.href === 'string') {
			node.href = rewrite_internal_page_href(node.href, target_slugs, new_slug, link_languages);
		}
	}
}

export const save_page_translation = command(
	v.object({
		document_id: v.string(),
		nodes: v.record(v.string(), v.any()),
		language: v.string(),
		translation_revision: v.string()
	}),
	async (input) => {
		require_editor(getRequestEvent().locals);
		const result = await with_asset_cleanup(() => save_translated_document(input));
		void snapshot_if_stale();
		return result;
	}
);

/**
 * What tells a saved page from the one an editor loaded: its documents'
 * versions, and in another language its translation's revision. A tab also
 * says whether it is editing the page, and learns whether another one was first.
 */
export const get_page_versions = query(
	v.object({
		document_id: v.string(),
		language: v.string(),
		tab: v.string(),
		editing: v.boolean()
	}),
	async ({ document_id, language, tab, editing }) => {
		require_editor(getRequestEvent().locals);
		const versions = await get_document_versions(document_id);
		return {
			// Null once the page is deleted.
			versions,
			translation_revision:
				versions && site.languages.slice(1).includes(language)
					? await get_translation_revision(document_id, language)
					: null,
			editing_elsewhere: check_in_editing(
				`${site.origin}${site.base} ${document_id}`,
				tab,
				editing && !!versions
			)
		};
	}
);

/** Save a page, splitting the shared documents (banner, nav, footer) back out. */
export const save_page = command(save_page_input_schema, async (combined_doc) => {
	require_editor(getRequestEvent().locals);
	if (combined_doc.language && combined_doc.language !== site.languages[0])
		error(400, 'Use the translation save command for additional languages.');

	const existing = await get_optional_doc_from_db(combined_doc.document_id);
	if (combined_doc.create && existing) {
		error(409, `Document already exists: ${combined_doc.document_id}`);
	}
	const { create, slug } = combined_doc;
	const created_slug =
		create && slug !== undefined ? await check_new_page_slug(combined_doc.document_id, slug) : null;
	if (created_slug && !created_slug.ok) return created_slug;
	const moved_slug =
		!create && slug !== undefined ? await check_page_slug(combined_doc.document_id, slug) : null;
	if (moved_slug && !moved_slug.ok) return moved_slug;

	// Links come back resolved for the site; stored links never include the base.
	const baseline = existing
		? await combine_page_document(existing)
		: { document_id: combined_doc.document_id, nodes: {} };
	const { nodes } = normalize_hrefs(
		{ document_id: combined_doc.document_id, nodes: structuredClone(combined_doc.nodes) },
		baseline,
		site
	);

	let version: string;
	try {
		({ version } = await persist_document(combined_doc.document_id, nodes, {
			edit: { loaded_versions: combined_doc.loaded_versions, changed: combined_doc.changed },
			slug_base: combined_doc.create
				? (created_slug?.ok && created_slug.slug) ||
					extract_page_metadata({ document_id: combined_doc.document_id, nodes }).title ||
					'Untitled page'
				: undefined,
			anchor_renames: combined_doc.anchor_renames
		}));
	} catch (err) {
		if (err instanceof InvalidDocumentError) error(400, err.message);
		if (err instanceof VersionConflictError) {
			return { ok: false as const, code: 'version_conflict' as const, message: err.message };
		}
		throw err;
	}
	// The content is saved either way; a URL that could not follow is reported with it.
	const moved = moved_slug?.ok ? await set_page_slug(combined_doc.document_id, moved_slug) : null;

	return {
		ok: true as const,
		url_error: moved?.ok === false ? moved.message : undefined,
		version,
		document_id: combined_doc.document_id,
		slug: (await is_home_page_document_id(combined_doc.document_id))
			? null
			: await backend.get_active_slug(combined_doc.document_id),
		created: !!combined_doc.create
	};
});

/** The slug a page's new title suggests, suffixed when another page has it. */
export const suggest_page_slug = command(
	v.object({ document_id: v.string(), slug: v.string() }),
	async ({ document_id, slug }) => {
		require_editor(getRequestEvent().locals);
		return free_slug(document_id, slug);
	}
);

/** The slug a new page can have, or why it cannot. */
async function check_new_page_slug(document_id: string, slug: string) {
	const normalized_slug = slugify(slug, { lower: true, strict: true, trim: true });
	if (!normalized_slug) {
		return create_page_url_error_result('page_url_empty', 'Page URL cannot be empty');
	}
	if ((await free_slug(document_id, normalized_slug)) !== normalized_slug) {
		return create_page_url_error_result(
			'page_url_taken',
			'That Page URL is already in use or reserved. Try another one.'
		);
	}
	return { ok: true as const, slug: normalized_slug };
}

/** The slug a page can move to, or why it cannot. */
async function check_page_slug(document_id: string, slug: string) {
	const normalized_slug = slugify(slug, { lower: true, strict: true, trim: true });

	if (!normalized_slug) {
		return create_page_url_error_result('page_url_empty', 'Page URL cannot be empty');
	}

	if (is_reserved_route_slug(normalized_slug)) {
		return create_page_url_error_result(
			'page_url_reserved',
			'That Page URL is reserved by Editable and cannot be used.'
		);
	}

	if (is_reserved_language_slug(normalized_slug, site.languages)) {
		return create_page_url_error_result(
			'page_url_reserved',
			'That Page URL is reserved by a language homepage and cannot be used.'
		);
	}

	if (is_reserved_markdown_slug(normalized_slug)) {
		return create_page_url_error_result(
			'page_url_reserved',
			'That Page URL is reserved by a markdown page and cannot be used.'
		);
	}

	const existing_doc = await get_optional_doc_from_db(document_id);
	if (!existing_doc) {
		return create_page_url_error_result('page_not_found', `Document not found: ${document_id}`);
	}

	const home_page_id = await get_home_page_id_from_db();
	if (home_page_id === document_id) {
		return create_page_url_error_result(
			'home_page_url_locked',
			'The home page URL cannot be changed'
		);
	}

	const current_active_slug = await backend.get_active_slug(document_id);
	if (!current_active_slug) {
		return create_page_url_error_result(
			'active_slug_missing',
			`Active slug not found for document: ${document_id}`
		);
	}

	const existing_slug = await backend.resolve_slug(normalized_slug);
	if (existing_slug && existing_slug.document_id !== document_id && existing_slug.is_active) {
		return create_page_url_error_result(
			'page_url_used_by_other_page',
			'URL is already in use by another page. Rename that page first.'
		);
	}
	return { ok: true as const, slug: normalized_slug, current_slug: current_active_slug };
}

/** Move a page to a slug check_page_slug allowed, keeping its earlier slugs as redirects. */
async function set_page_slug(
	document_id: string,
	{ slug: normalized_slug, current_slug }: { slug: string; current_slug: string }
) {
	if (normalized_slug === current_slug) return { ok: true as const };

	const now = new Date().toISOString();
	const [all_slugs, documents, translations] = await Promise.all([
		backend.list_slugs(),
		backend.list_documents(),
		backend.list_translations()
	]);
	const own_slugs = all_slugs.filter((record) => record.document_id === document_id);
	const slugs = [
		...own_slugs
			.filter((record) => record.is_active)
			.map((record) => ({ ...record, is_active: false })),
		{ slug: normalized_slug, document_id, is_active: true, created_at: now }
	];
	const targets = new Map(all_slugs.map((record) => [record.slug, record.document_id]));
	for (const record of slugs) targets.set(record.slug, record.document_id);

	// Links through any of the page's slugs now use the new one. They still point
	// at the same page, so this is not a content change and leaves updated_at alone.
	const target_slugs = new Set(own_slugs.map((record) => record.slug));
	const link_languages = [
		...new Set([...site.languages, ...translations.map((row) => row.language)])
	];
	const rewritten = documents.flatMap((record) => {
		const data = structuredClone(record.data);
		rewrite_internal_page_hrefs(data.nodes, target_slugs, normalized_slug, link_languages);
		return JSON.stringify(data) === JSON.stringify(record.data) ? [] : [{ ...record, data }];
	});
	const rewritten_translations = translations.flatMap(({ version, ...row }) => {
		let map: TranslationMap;
		try {
			map = JSON.parse(row.value);
		} catch {
			return []; // A malformed translation is replaced on its document's next save.
		}
		for (const payload of translation_payloads(map))
			rewrite_internal_page_hrefs(
				payload.nodes ?? {},
				target_slugs,
				normalized_slug,
				link_languages
			);
		const value = JSON.stringify(map);
		return value === row.value ? [] : [{ row: { ...row, value }, version }];
	});

	try {
		await backend.save_documents({
			expect: {
				documents: Object.fromEntries(
					rewritten.map((record) => [record.document_id, record.version])
				),
				translations: rewritten_translations.map(({ row, version }) => ({
					document_id: row.document_id,
					language: row.language,
					version
				}))
			},
			documents: rewritten.map(({ version: _, ...record }) => record),
			document_refs: rewritten.map((record) => document_refs_of(record.data, targets)),
			translations: { put: rewritten_translations.map(({ row }) => row) },
			slugs
		});
	} catch (err) {
		if (!(err instanceof ConflictError)) throw err;
		return create_page_url_error_result(
			'page_changed',
			'A page changed while its links were being updated. Try again.'
		);
	}
	return { ok: true as const };
}

export const update_page_slug = command(update_page_slug_input_schema, async (input) => {
	require_editor(getRequestEvent().locals);
	const checked = await check_page_slug(input.document_id, input.slug);
	if (!checked.ok) return checked;
	const result = await set_page_slug(input.document_id, checked);
	if (!result.ok) return result;
	return { ok: true, document_id: input.document_id, page_href: `/${checked.slug}` };
});
