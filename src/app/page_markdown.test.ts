import { expect, it } from 'vitest';
import { page_markdown, prefers_markdown } from './page_markdown.js';
import type { Document } from 'svedit';

const site = { origin: 'https://example.com', base: '/alice', languages: [] };
const text = (content: string, marks: unknown[] = []) => ({ content, marks, annotations: [] });
const array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

const document: Document = {
	document_id: 'page_1',
	nodes: {
		page_1: {
			id: 'page_1',
			type: 'page',
			title: text('About'),
			description: text('Who we are'),
			body: array(['prose_1', 'code_1', 'gallery_1', 'accordion_1']),
			nav: 'nav_1'
		},
		nav_1: { id: 'nav_1', type: 'nav', start_items: array([]) },
		prose_1: {
			id: 'prose_1',
			type: 'prose',
			body: array(['heading_1', 'paragraph_1', 'list_1', 'buttons_1'])
		},
		heading_1: { id: 'heading_1', type: 'heading_2', content: text('Our story') },
		paragraph_1: {
			id: 'paragraph_1',
			type: 'paragraph',
			content: text('A *small* team, 👩‍💻 with a long story.', [
				{ start_offset: 18, end_offset: 20, node_id: 'strong_1' },
				{ start_offset: 25, end_offset: 35, node_id: 'link_1' }
			])
		},
		strong_1: { id: 'strong_1', type: 'strong' },
		link_1: { id: 'link_1', type: 'link', href: '/alice/story' },
		list_1: {
			id: 'list_1',
			type: 'list',
			layout: 'decimal',
			list_items: array(['item_1', 'item_2'])
		},
		item_1: { id: 'item_1', type: 'list_item', content: text('One') },
		item_2: { id: 'item_2', type: 'list_item', content: text('Two') },
		buttons_1: { id: 'buttons_1', type: 'button_group', buttons: array(['button_1']) },
		button_1: { id: 'button_1', type: 'button', href: '#contact', label: text('Contact us') },
		code_1: { id: 'code_1', type: 'code_block', language: 'js', content: text('a```b') },
		gallery_1: { id: 'gallery_1', type: 'gallery', gallery_items: array(['gallery_item_1']) },
		gallery_item_1: {
			id: 'gallery_item_1',
			type: 'gallery_item',
			href: 'https://example.org',
			media: 'image_1'
		},
		image_1: { id: 'image_1', type: 'image', src: 'abc.webp', alt: 'The house' },
		accordion_1: { id: 'accordion_1', type: 'accordion', items: array(['accordion_item_1']) },
		accordion_item_1: {
			id: 'accordion_item_1',
			type: 'accordion_item',
			title: text('Why?'),
			body: array(['paragraph_2'])
		},
		paragraph_2: { id: 'paragraph_2', type: 'paragraph', content: text('Because.') }
	}
};

it('renders the page body as Markdown, without the shared documents', () => {
	expect(page_markdown(document, { site, page_url: 'https://example.com/alice/about' })).toBe(
		[
			'---',
			'title: "About"',
			'description: "Who we are"',
			'url: "https://example.com/alice/about"',
			'---',
			'',
			'## Our story',
			'',
			// Offsets count graphemes, so the emoji is one; text outside marks is escaped.
			'A \\*small\\* team, 👩‍💻 **wi**th a [long story](https://example.com/alice/story).',
			'',
			'1. One\n2. Two',
			'',
			'[Contact us](https://example.com/alice/about#contact)',
			'',
			'````js\na```b\n````',
			'',
			'[![The house](https://example.com/alice/assets/abc.webp)](https://example.org/)',
			'',
			'Why?',
			'',
			'Because.',
			''
		].join('\n')
	);
});

it('sets tab labels in bold', () => {
	const tabs: Document = {
		document_id: 'page_1',
		nodes: {
			page_1: { id: 'page_1', type: 'page', title: text('Plans'), body: array(['tabs_1']) },
			tabs_1: { id: 'tabs_1', type: 'tabs', items: array(['tab_1']) },
			tab_1: { id: 'tab_1', type: 'tab', label: text('Yearly'), body: array(['paragraph_1']) },
			paragraph_1: { id: 'paragraph_1', type: 'paragraph', content: text('Two months free.') }
		}
	};
	expect(page_markdown(tabs, { site, page_url: null })).toContain(
		'\n\n**Yearly**\n\nTwo months free.\n'
	);
});

it('keeps links relative without a page URL', () => {
	expect(page_markdown(document, { site, page_url: null })).toContain('[long story](/alice/story)');
});

it.each([
	['text/markdown', true],
	['text/markdown, text/html;q=0.9', true],
	['text/html, text/markdown', false],
	['text/markdown;q=0.5, */*', false],
	['*/*', false],
	['text/*', false],
	[null, false]
])('prefers Markdown for Accept: %s → %s', (accept, expected) => {
	expect(prefers_markdown(accept)).toBe(expected);
});
