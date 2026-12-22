// Page documents as Markdown, for agents and LLMs that read the site.
//
// The page body is walked in schema order, so every node type renders without
// its own rule: text properties become paragraphs, media become images, and a
// node's link wraps its first text. Only the shapes Markdown has its own syntax
// for are spelled out. The banner, nav, and footer are left out.

import { ASSET_BASE } from '#app/config.js';
import { document_schema } from '#app/document_schema.js';
import { resolve_href, type SiteLinks } from '#app/document_links.js';
import { extract_page_metadata } from '#app/page_metadata.js';
import type { Document } from 'svedit';

type Context = { nodes: Document['nodes']; site: SiteLinks; url: (href: string) => string };

type Text = {
	content?: string;
	marks?: { start_offset: number; end_offset: number; node_id: string }[];
};

const HEADINGS: Record<string, string> = {
	heading_1_xl: '#',
	heading_1: '#',
	heading_2: '##',
	heading_3: '###',
	heading_4: '####'
};

// Highlights have no Markdown syntax and stay plain text.
const DELIMITERS: Record<string, string> = { strong: '**', emphasis: '*', strikethrough: '~~' };

const escape = (text: string) => text.replace(/[\\`*_~[\]<]/g, '\\$&').replaceAll('\n', '\\\n');

/** Text with its marks, which never nest or overlap, at grapheme offsets. */
function inline(text: Text | undefined, ctx: Context): string {
	if (!text?.content) return '';
	const graphemes = [...new Intl.Segmenter().segment(text.content)].map(({ segment }) => segment);
	const slice = (start: number, end?: number) => graphemes.slice(start, end).join('');
	let markdown = '';
	let offset = 0;
	for (const mark of (text.marks ?? []).toSorted((a, b) => a.start_offset - b.start_offset)) {
		const node = ctx.nodes[mark.node_id];
		const marked = slice(mark.start_offset, mark.end_offset);
		markdown += escape(slice(offset, mark.start_offset));
		if (node?.type === 'link') markdown += `[${escape(marked)}](${ctx.url(node.href)})`;
		else if (node?.type === 'code') markdown += `\`${marked}\``;
		else
			markdown += `${DELIMITERS[node?.type] ?? ''}${escape(marked)}${DELIMITERS[node?.type] ?? ''}`;
		offset = mark.end_offset;
	}
	return markdown + escape(slice(offset));
}

/** A node and what it contains as Markdown blocks. */
function blocks(id: string, ctx: Context): string[] {
	const node = ctx.nodes[id];
	if (!node) return [];
	if (node.type === 'image' || node.type === 'video') {
		if (!node.src || node.src.startsWith('blob:')) return [];
		const src = ctx.url(resolve_href(`${ASSET_BASE}/${node.src}`, ctx.site));
		return [`${node.type === 'image' ? '!' : ''}[${escape(node.alt || '')}](${src})`];
	}
	if (node.type === 'code_block') {
		const content: string = node.content?.content ?? '';
		const longest = Math.max(2, ...(content.match(/`+/g) ?? []).map((run) => run.length));
		const fence = '`'.repeat(longest + 1);
		return [`${fence}${node.language === 'plain' ? '' : node.language}\n${content}\n${fence}`];
	}
	if (node.type === 'list') {
		const ordered = node.layout === 'decimal' || node.layout === 'lower-alpha';
		const items = node.list_items.nodes.map(
			(item_id: string, index: number) =>
				`${ordered ? `${index + 1}.` : '-'} ${inline(ctx.nodes[item_id]?.content, ctx)}`
		);
		return items.length ? [items.join('\n')] : [];
	}
	let href = typeof node.href === 'string' && node.href ? ctx.url(node.href) : '';
	const result: string[] = [];
	const properties: Record<string, { type: string }> = document_schema[node.type]?.properties ?? {};
	for (const [name, property] of Object.entries(properties)) {
		const value = node[name];
		if (property.type === 'text') {
			let text = inline(value, ctx);
			if (!text) continue;
			// A label looks like the content after it otherwise.
			if (node.type === 'tab') text = `**${text.trim()}**`;
			if (href) [text, href] = [`[${text}](${href})`, ''];
			result.push(HEADINGS[node.type] ? `${HEADINGS[node.type]} ${text}` : text);
		} else if (property.type === 'node') {
			result.push(...blocks(value, ctx));
		} else if (property.type === 'node_array') {
			for (const child_id of value?.nodes ?? []) result.push(...blocks(child_id, ctx));
		}
	}
	// A link without text, such as a linked gallery image, wraps its image.
	if (href && result[0]?.startsWith('![')) result[0] = `[${result[0]}](${href})`;
	else if (href) result.push(`<${href}>`);
	return result;
}

/**
 * A page's body as Markdown, with its title, description, and URL as front
 * matter. Links are made absolute against page_url, or kept as they are without one.
 */
export function page_markdown(
	document: Document,
	{ site, page_url }: { site: SiteLinks; page_url: string | null }
): string {
	const ctx: Context = {
		nodes: document.nodes,
		site,
		url: (href) => (page_url ? new URL(href, page_url).href : href)
	};
	const { title, description } = extract_page_metadata(document);
	const front_matter = Object.entries({ title, description, url: page_url })
		.filter(([, value]) => value)
		.map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
	const body = (document.nodes[document.document_id]?.body?.nodes ?? []).flatMap((id: string) =>
		blocks(id, ctx)
	);
	const header = front_matter.length ? `---\n${front_matter.join('\n')}\n---\n\n` : '';
	return `${header}${body.join('\n\n')}\n`;
}

/** Whether an Accept header ranks Markdown above HTML; the most specific range decides. */
export function prefers_markdown(accept: string | null): boolean {
	const ranges = (accept ?? '').split(',').map((part) => {
		const [range, ...params] = part.split(';').map((value) => value.trim().toLowerCase());
		const q = params.find((param) => param.startsWith('q='));
		return { range, q: q ? Number(q.slice(2)) : 1 };
	});
	const quality = (type: string) =>
		ranges.find(({ range }) => range === type) ??
		ranges.find(({ range }) => range === 'text/*') ??
		ranges.find(({ range }) => range === '*/*');
	return (quality('text/markdown')?.q ?? 0) > (quality('text/html')?.q ?? 0);
}
