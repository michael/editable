import { site } from './server_site.js';
import { normalize_href, normalize_hrefs, parse_internal_page_href } from './document_links.js';
import { language_path } from './languages.js';
import { getRequestEvent, query, command } from '$app/server';
import { get_translation_revision, save_translated_document } from './server_translations.js';
import { check_in_editing } from './server_editing.js';
import { error } from '@sveltejs/kit';
import * as v from 'valibot';
import { backend } from '#app/services.js';
import {
	InvalidDocumentError,
	VersionConflictError,
	combine_page_document,
	get_optional_doc_from_db,
	is_home_page_document_id,
	persist_document,
	free_slug,
	get_document_versions,
	with_asset_cleanup
} from '#app/server_documents.js';

import { build_page_browser_data } from '#app/page_browser_data.js';
import {
	check_new_page_slug,
	check_page_slug,
	delete_page_document,
	set_page_slug
} from '#app/server_pages.js';
import { snapshot_if_stale } from '#lib/server/db_snapshot.js';
import { extract_page_metadata } from '#app/page_metadata.js';
import type { PreviewMediaNode } from '#app/page_metadata.js';
import { require_editor } from '#lib/server/auth.js';
import { get_auth } from './server_auth.js';
import { count_connected_apps, revoke_all_grants } from '#app/server_oauth.js';
import {
	get_published_path,
	list_changes,
	publish_origin,
	publish_status,
	start_publishing,
	stop_publishing
} from '#app/server_publish.js';

// Whatever the login dialog sends; Editable's own dialog sends the password.
const log_in_input_schema = v.record(v.string(), v.string());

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

/** Start publishing the site, or only what was edited; get_publish_status tells when it is done. */
export const publish_site = command(v.object({ everything: v.boolean() }), async (options) => {
	require_editor(getRequestEvent().locals);
	if (!publish_origin()) error(400, 'Publishing is not set up.');
	start_publishing(options);
	await get_publish_status().refresh();
});

/** Stop publishing the site; get_publish_status tells when it has. */
export const stop_publish = command(v.void(), async () => {
	require_editor(getRequestEvent().locals);
	stop_publishing();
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
	return { ok: true, ...(await delete_page_document(document_id)) };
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

export const update_page_slug = command(update_page_slug_input_schema, async (input) => {
	require_editor(getRequestEvent().locals);
	const checked = await check_page_slug(input.document_id, input.slug);
	if (!checked.ok) return checked;
	const result = await set_page_slug(input.document_id, checked);
	if (!result.ok) return result;
	return { ok: true, document_id: input.document_id, page_href: `/${checked.slug}` };
});
