import { ASSET_BASE, ASSET_ID_REGEX, VARIANT_WIDTHS_SET } from '#app/config.js';
import { document_schema } from '#app/document_schema.js';
import { collect_node_ids_in_order } from '#lib/document_graph.js';
import type { Document } from 'svedit';

// Shared helpers for deriving page and site metadata from documents.
//
// Derivation rules (explicit values always win):
// - title: page.title → first heading of the highest level, those outside tabs before those
//   inside → first paragraph-like text
// - description: page.description → first paragraph-like text that didn't supply the title,
//   shortened at a word to about the length search results show
// - preview media: page.image (when saved) → first image large enough to share → first video
// - favicon: the nav's favicon image
//
// Derived titles/descriptions may be empty strings — callers decide on
// presentation fallbacks like 'Untitled page'.

/** Heading types by level, the highest first, as candidates for the title. */
const HEADING_LEVELS: Record<string, number> = {
	heading_1_xl: 1,
	heading_1: 1,
	heading_2: 2,
	heading_3: 3,
	heading_4: 4
};
const DESCRIPTION_NODE_TYPES = [
	'paragraph_sm',
	'paragraph',
	'paragraph_lg',
	'paragraph_xl',
	'list_item'
];

/** Width of the resized variant used for social preview images (og:image). */
const SOCIAL_IMAGE_WIDTH = 1536;

/** Width of the resized variant used for the favicon. */
const FAVICON_WIDTH = 320;

/** Narrower images, such as icons and logos, make poor previews and are passed over. */
const MIN_PREVIEW_IMAGE_WIDTH = 600;

/** Derived descriptions are shortened to about the length search results and link previews show. */
const MAX_DESCRIPTION_LENGTH = 160;

export type PreviewMediaNode = {
	type: string;
	src: string;
	width: number;
	height: number;
	alt: string;
	scale: number;
	focal_point_x: number;
	focal_point_y: number;
	object_fit: string;
	show_controls?: boolean;
	mime_type: string | undefined;
};

export type PageMetadata = {
	title: string;
	/** The page's own title, and its top heading, which the title falls back to. */
	explicit_title: string;
	heading_title: string;
	description: string | null;
	preview_media_node: PreviewMediaNode | null;
};

export type SocialImage = {
	url: string;
	width: number | null;
	height: number | null;
	alt: string;
};

export type SiteMetadata = {
	favicon: { href: string; type: string | null } | null;
};

function extract_plain_text(text: { content?: string } | null | undefined): string {
	if (!text || typeof text.content !== 'string') return '';
	return text.content.trim();
}

function is_saved_media(media_node: PreviewMediaNode | null | undefined): boolean {
	return !!media_node?.src && !media_node.src.startsWith('blob:');
}

function is_vector_or_gif(media_node: PreviewMediaNode): boolean {
	const mime_type = media_node.mime_type;
	if (mime_type) return mime_type === 'image/svg+xml' || mime_type === 'image/gif';
	return media_node.src.endsWith('.svg') || media_node.src.endsWith('.gif');
}

/**
 * Resized variants exist only for saved raster images (not SVGs, not GIFs).
 */
function has_variants(media_node: PreviewMediaNode): boolean {
	return ASSET_ID_REGEX.test(media_node.src) && !is_vector_or_gif(media_node);
}

/** An image from the page that services can show as its preview. */
function is_preview_image(media_node: PreviewMediaNode): boolean {
	return (
		is_saved_media(media_node) &&
		!is_vector_or_gif(media_node) &&
		media_node.width >= MIN_PREVIEW_IMAGE_WIDTH
	);
}

/** Text shortened at a word to at most `max` characters, ending in an ellipsis when shortened. */
function shorten(text: string, max: number): string {
	if (text.length <= max) return text;
	const cut = text.slice(0, max - 1);
	const word_end = cut.lastIndexOf(' ');
	return `${(word_end > 0 ? cut.slice(0, word_end) : cut).replace(/[\s,;:.–—-]+$/, '')}…`;
}

/**
 * Resolve the asset URL for a media node, preferring a resized variant when
 * one exists for the given target width.
 */
function get_media_asset_url(
	media_node: PreviewMediaNode | null | undefined,
	target_width?: number
): string | null {
	if (!is_saved_media(media_node)) return null;

	const node = media_node as PreviewMediaNode;

	if (
		target_width &&
		VARIANT_WIDTHS_SET.has(target_width) &&
		node.width > target_width &&
		has_variants(node)
	) {
		const asset_stem = node.src.slice(0, node.src.lastIndexOf('.'));
		return `${ASSET_BASE}/${asset_stem}/w${target_width}.webp`;
	}

	return `${ASSET_BASE}/${node.src}`;
}

/**
 * Resolve the social preview image (og:image) for a preview media node.
 * Videos are skipped — social cards need a raster image.
 */
export function get_social_image(
	media_node: PreviewMediaNode | null | undefined
): SocialImage | null {
	if (media_node?.type !== 'image' || !is_saved_media(media_node)) return null;

	const url = get_media_asset_url(media_node, SOCIAL_IMAGE_WIDTH);
	if (!url) return null;

	const is_variant = url !== `${ASSET_BASE}/${media_node.src}`;
	const width = is_variant ? SOCIAL_IMAGE_WIDTH : media_node.width || null;
	const height = is_variant
		? Math.round((SOCIAL_IMAGE_WIDTH * media_node.height) / media_node.width)
		: media_node.height || null;

	return {
		url,
		width,
		height,
		alt: media_node.alt || ''
	};
}

function collect_page_body_node_ids(page_doc: Document | null | undefined): string[] {
	if (!page_doc?.document_id || !page_doc.nodes) {
		return [];
	}

	const page_root = page_doc.nodes[page_doc.document_id];

	if (!page_root?.body?.nodes) {
		return [page_doc.document_id];
	}

	const body_node_ids = [page_doc.document_id];
	const seen_ids = new Set(body_node_ids);

	for (const child_id of page_root.body.nodes) {
		const subtree_ids = collect_node_ids_in_order(child_id, page_doc.nodes, document_schema);
		for (const subtree_id of subtree_ids) {
			if (seen_ids.has(subtree_id)) continue;
			seen_ids.add(subtree_id);
			body_node_ids.push(subtree_id);
		}
	}

	return body_node_ids;
}

export function extract_page_metadata(page_doc: Document | null | undefined): PageMetadata {
	if (!page_doc?.document_id || !page_doc.nodes) {
		return {
			title: '',
			explicit_title: '',
			heading_title: '',
			description: null,
			preview_media_node: null
		};
	}

	const page_root = page_doc.nodes[page_doc.document_id];
	const explicit_title = extract_plain_text(page_root?.title);
	const explicit_description = extract_plain_text(page_root?.description);
	const explicit_image_node = (typeof page_root?.image === 'string'
		? (page_doc.nodes[page_root.image] ?? null)
		: null) as unknown as PreviewMediaNode | null;

	let heading_title = '';
	let heading_level = Infinity;
	let is_in_tabs = false;
	let first_image_node: PreviewMediaNode | null = null;
	let first_video_node: PreviewMediaNode | null = null;

	// The first texts on the page, for the title when there is no heading, and the description.
	const texts: string[] = [];

	for (const node_id of collect_page_body_node_ids(page_doc)) {
		const node = page_doc.nodes[node_id];
		if (!node) continue;

		// Tabs only sit directly in the page body, so the next block there ends them.
		if (page_root?.body?.nodes.includes(node_id)) is_in_tabs = node.type === 'tabs';

		if (
			!first_image_node &&
			node.type === 'image' &&
			is_preview_image(node as unknown as PreviewMediaNode)
		) {
			first_image_node = node as unknown as PreviewMediaNode;
		} else if (!first_video_node && node.type === 'video') {
			// Previews always loop silently.
			first_video_node = { ...node, show_controls: false } as unknown as PreviewMediaNode;
		}

		// Any heading outside tabs outranks those inside, which a closed tab may hide.
		const level = HEADING_LEVELS[node.type] + (is_in_tabs ? 10 : 0);
		const heading_text = level < heading_level ? extract_plain_text(node.content) : '';
		if (heading_text) {
			heading_title = heading_text;
			heading_level = level;
		}

		if (texts.length < 3 && DESCRIPTION_NODE_TYPES.includes(node.type)) {
			const text = extract_plain_text(node.content);
			if (text) texts.push(text);
		}
	}

	const title = explicit_title || heading_title || texts[0] || '';
	// The description does not repeat the title, such as a text that supplied it.
	const derived_description = texts.find((text) => text !== title) ?? '';

	const preview_media_node = is_saved_media(explicit_image_node)
		? explicit_image_node
		: first_image_node || first_video_node;

	return {
		title,
		explicit_title,
		heading_title,
		description:
			explicit_description || shorten(derived_description, MAX_DESCRIPTION_LENGTH) || null,
		preview_media_node
	};
}

/** Derive site-level metadata from the nav document, which holds the site's favicon. */
export function extract_site_metadata(nav_doc: Document | null | undefined): SiteMetadata {
	const nav = nav_doc?.nodes?.[nav_doc.document_id];
	const image_node = typeof nav?.favicon === 'string' ? nav_doc.nodes[nav.favicon] : null;
	const favicon_media_node = (image_node?.type === 'image'
		? image_node
		: null) as unknown as PreviewMediaNode | null;
	const favicon_href = get_media_asset_url(favicon_media_node, FAVICON_WIDTH);

	if (!favicon_media_node || !favicon_href) {
		return { favicon: null };
	}

	const is_variant = favicon_href !== `${ASSET_BASE}/${favicon_media_node.src}`;

	return {
		favicon: {
			href: favicon_href,
			type: is_variant ? 'image/webp' : favicon_media_node.mime_type || null
		}
	};
}
