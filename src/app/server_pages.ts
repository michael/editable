import { error } from '@sveltejs/kit';
import slugify from 'slugify';
import type { DocumentNode } from 'svedit';
import { translation_payloads } from '#lib/asset_references.js';
import { ConflictError } from '#lib/server/backend.js';
import { is_reserved_markdown_slug } from './markdown/registry.js';
import { parse_internal_page_href } from './document_links.js';
import { is_reserved_language_slug } from './languages.js';
import { site } from './server_site.js';
import { backend } from './services.js';
import type { TranslationMap } from './translations.js';
import {
	assert_not_publishing,
	document_refs_of,
	free_slug,
	get_home_page_id_from_db,
	get_optional_doc_from_db,
	is_reserved_route_slug,
	with_asset_cleanup
} from './server_documents.js';

// Changing a page's URL and deleting a page, for the editor, the MCP server, and `pnpm content`.

function create_page_url_error_result(code: string, message: string) {
	return {
		ok: false as const,
		code,
		message
	};
}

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

/** The slug a new page can have, or why it cannot. */
export async function check_new_page_slug(document_id: string, slug: string) {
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
export async function check_page_slug(document_id: string, slug: string) {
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
export async function set_page_slug(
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

	assert_not_publishing();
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

/**
 * Delete a page with its slugs and translations. Returns the documents that still link
 * to it, so their links can be fixed.
 */
export async function delete_page_document(document_id: string) {
	if (document_id === (await get_home_page_id_from_db()))
		error(400, 'The home page cannot be deleted');
	const existing = await backend.get_document(document_id);
	if (!existing) error(404, `Document not found: ${document_id}`);
	if (existing.type !== 'page')
		error(400, 'Only pages can be deleted; the banner, navigation, and footer are shared.');

	const linked_from = (await backend.list_document_refs())
		.filter((refs) => refs.document_id !== document_id && refs.target_ids.includes(document_id))
		.map((refs) => refs.document_id);
	await with_asset_cleanup(() => {
		assert_not_publishing();
		return backend.delete_page(document_id);
	});
	return { document_id, linked_from };
}
