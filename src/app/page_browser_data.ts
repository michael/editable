import { backend } from '#app/services.js';
import type { DocumentRecord } from '#lib/server/backend.js';
import { get_home_page_id_from_db, shared_document_types } from '#app/server_documents.js';
import { is_reserved_language_slug, language_href } from '#app/languages.js';
import { language_alternates } from '#app/seo.js';
import { latest_modified, type SitemapEntry } from '#lib/server/sitemap.js';
import { site } from '#app/server_site.js';
import {
	get_markdown_page,
	get_markdown_page_pathnames,
	is_reserved_markdown_slug
} from '#app/markdown/registry.js';
import { extract_page_metadata } from '#app/page_metadata.js';
import type { PreviewMediaNode } from '#app/page_metadata.js';
import { build_page_forest } from '#app/page_tree.js';

export type PageSummary = {
	document_id: string;
	title: string;
	description: string | null;
	preview_media_node: PreviewMediaNode | null;
	page_href: string;
	slug: string;
	shadowed_by_markdown: boolean;
	shadowed_by_language: boolean;
	created_at: string | null;
	updated_at: string | null;
};

export type PageTreeNode = PageSummary & { children: PageTreeNode[] };

// Content is read for this many pages at once, since all of a large site would fill the memory.
const BATCH_SIZE = 50;

async function summarize_pages(): Promise<PageSummary[]> {
	const active_slugs = new Map(
		(await backend.list_slugs())
			.filter((record) => record.is_active)
			.map((record) => [record.document_id, record.slug])
	);
	const summaries = new Map<string, PageSummary>();
	let after = '';
	let previous_size;
	// Counts new pages, so a backend that returns every page each time ends the loop too.
	do {
		previous_size = summaries.size;
		for (const page of await backend.list_documents('page', { after, limit: BATCH_SIZE })) {
			after = page.document_id;
			summaries.set(after, summarize_page(page, active_slugs.get(after) ?? null));
		}
	} while (summaries.size === previous_size + BATCH_SIZE);
	return [...summaries.values()];
}

function summarize_page(page_doc: DocumentRecord, active_slug: string | null): PageSummary {
	const metadata = extract_page_metadata(page_doc.data);
	return {
		document_id: page_doc.document_id,
		title: metadata.title || 'Untitled page',
		description: metadata.description,
		preview_media_node: metadata.preview_media_node,
		page_href: active_slug ? `/${active_slug}` : '/',
		slug: active_slug ?? '',
		shadowed_by_markdown: active_slug ? is_reserved_markdown_slug(active_slug) : false,
		shadowed_by_language: active_slug
			? is_reserved_language_slug(active_slug, site.languages)
			: false,
		created_at: page_doc.created_at ?? null,
		updated_at: page_doc.updated_at ?? null
	};
}

/** What tells one saved state of each document from another: its URL, and its and its translations' versions. */
export async function get_saved_states(): Promise<Record<string, string>> {
	const versions: Record<string, string[]> = {};
	for (const { document_id, version } of await backend.list_versions())
		(versions[document_id] ??= []).push(version);
	const slugs = new Map(
		(await backend.list_slugs())
			.filter((record) => record.is_active)
			.map((record) => [record.document_id, record.slug])
	);
	return Object.fromEntries(
		// Backends list versions in any order.
		Object.entries(versions).map(([id, list]) => [id, `${slugs.get(id) ?? ''} ${list.sort()}`])
	);
}

/** Every page and shared document by id, with its saved state. */
export type SiteContent = Record<string, { title: string; path: string; state: string }>;

const shared_document_titles = { banner: 'Banner', nav: 'Navigation', footer: 'Footer' };

export async function get_site_content(): Promise<SiteContent> {
	const home_page_id = await get_home_page_id_from_db();
	const states = await get_saved_states();
	const content: SiteContent = {};
	for (const type of shared_document_types)
		for (const { document_id } of await backend.list_documents(type))
			content[document_id] = {
				title: shared_document_titles[type],
				path: '',
				state: states[document_id]
			};
	for (const { document_id, title, page_href } of await summarize_pages())
		content[document_id] = {
			title: document_id === home_page_id ? 'Home' : title,
			path: page_href,
			state: states[document_id]
		};
	return content;
}

/** Build the same page tree used by the Pages drawer. */
export async function build_page_browser_data(
	pathname: string,
	home_only = false
): Promise<{
	home_page_id: string | null;
	current_document_id: string | null;
	page_forest: PageTreeNode[];
}> {
	const home_page_id = await get_home_page_id_from_db();
	const current_document_id =
		pathname === '/'
			? home_page_id
			: ((await backend.resolve_slug(pathname.slice(1)))?.document_id ?? null);
	const summaries = await summarize_pages();
	const summaries_by_id = new Map(summaries.map((summary) => [summary.document_id, summary]));
	// What every document links to, as recorded on its last save.
	const refs_by_document_id = new Map(
		(await backend.list_document_refs()).map((refs) => [refs.document_id, refs.target_ids])
	);
	const refs_by_page_id = new Map(
		summaries.map(({ document_id }) => [document_id, refs_by_document_id.get(document_id) ?? []])
	);
	// The home page also lists what the shared documents link to: banner and nav before its body, footer after.
	// Its body links are teasers, so a page they share with another page goes under that page.
	const weak_refs_by_root_id = new Map<string, Set<string>>();
	const home_page_doc = home_page_id ? await backend.get_document(home_page_id) : null;
	if (home_page_doc) {
		const [banner_refs, nav_refs, footer_refs] = shared_document_types.map((type) => {
			const shared_id = home_page_doc.data.nodes[home_page_doc.document_id]?.[type];
			return typeof shared_id === 'string' ? (refs_by_document_id.get(shared_id) ?? []) : [];
		});
		const home_body_refs = refs_by_page_id.get(home_page_doc.document_id) ?? [];
		refs_by_page_id.set(home_page_doc.document_id, [
			...banner_refs,
			...nav_refs,
			...home_body_refs,
			...footer_refs
		]);
		const shared_refs = new Set([...banner_refs, ...nav_refs, ...footer_refs]);
		weak_refs_by_root_id.set(
			home_page_doc.document_id,
			new Set(home_body_refs.filter((id) => !shared_refs.has(id)))
		);
	}
	const referenced_page_ids = new Set([...refs_by_page_id.values()].flat());
	const non_home_roots = summaries
		.filter(
			(summary) =>
				summary.document_id !== home_page_id && !referenced_page_ids.has(summary.document_id)
		)
		.sort((a, b) => {
			const a_updated_at = a.updated_at ?? a.created_at ?? '';
			const b_updated_at = b.updated_at ?? b.created_at ?? '';
			if (a_updated_at !== b_updated_at) return b_updated_at.localeCompare(a_updated_at);
			return a.title.localeCompare(b.title);
		});
	const root_ids = home_only ? [] : non_home_roots.map((summary) => summary.document_id);
	if (home_page_id && summaries_by_id.has(home_page_id)) root_ids.unshift(home_page_id);
	const page_forest = build_page_forest(
		root_ids,
		summaries_by_id,
		refs_by_page_id,
		weak_refs_by_root_id
	);
	const home_root = page_forest.find((node) => node.document_id === home_page_id);
	if (home_root) home_root.title = 'Home';
	return { home_page_id, current_document_id, page_forest };
}

/** Pages reachable from Home that their own URL serves, and the configured Markdown pages' paths. */
async function list_public_pages() {
	const { page_forest } = await build_page_browser_data('/', true);
	const pages: PageTreeNode[] = [];
	const queue = [...page_forest];
	for (const page of queue) {
		queue.push(...page.children);
		if (!page.shadowed_by_markdown && !page.shadowed_by_language) pages.push(page);
	}
	const markdown_paths = get_markdown_page_pathnames().filter(
		(path) => !is_reserved_language_slug(path.slice(1), site.languages)
	);
	return { pages, markdown_paths };
}

/** Return public URLs and saved timestamps for pages reachable from Home. */
export async function get_sitemap_entries() {
	const { languages } = site;
	const { pages, markdown_paths } = await list_public_pages();
	const modified_by_language = new Map<string, string | null>();
	for (let start = 0; start < pages.length; start += BATCH_SIZE) {
		const document_ids = pages.slice(start, start + BATCH_SIZE).map((page) => page.document_id);
		for (const row of await backend.list_translations({ document_ids }))
			modified_by_language.set(JSON.stringify([row.document_id, row.language]), row.updated_at);
	}
	const entries: SitemapEntry[] = [];
	for (const page of pages) {
		const alternates = language_alternates(page.page_href, languages);
		for (const language of languages.length ? languages : ['']) {
			entries.push({
				path: language ? language_href(page.page_href, language, languages) : page.page_href,
				// A page's own edits count; shared banner, nav, and footer edits would touch every page.
				lastmod: latest_modified([
					page.updated_at ?? page.created_at,
					modified_by_language.get(JSON.stringify([page.document_id, language]))
				]),
				alternates
			});
		}
	}
	for (const path of markdown_paths) entries.push({ path, lastmod: null });
	return entries;
}

/** The sitemap's pages in the main language, with their titles and descriptions, for llms.txt. */
export async function get_llms_pages() {
	const { pages, markdown_paths } = await list_public_pages();
	return [
		...pages.map(({ title, description, page_href }) => ({ title, description, path: page_href })),
		...markdown_paths.map((path) => ({
			title: get_markdown_page(path)?.markdown.match(/^# (.+)$/m)?.[1] ?? path,
			description: null,
			path
		}))
	];
}
