import { describe, expect, it } from 'vitest';
import { MEDIA_DEFAULTS } from '#app/document_schema.js';
import { extract_page_metadata, extract_site_metadata } from './page_metadata.js';
import type { Document } from 'svedit';

const text = (content: string) => ({ content, marks: [], annotations: [] });
const image = (id: string, props: Record<string, unknown> = {}) => ({
	id,
	type: 'image',
	...MEDIA_DEFAULTS,
	src: `${'a'.repeat(64)}.webp`,
	mime_type: 'image/webp',
	width: 1600,
	height: 900,
	...props
});

/** A page whose body holds the given nodes in order. */
function page(nodes: Record<string, unknown>[], root: Record<string, unknown> = {}): Document {
	return {
		document_id: 'page_1',
		nodes: {
			page_1: {
				id: 'page_1',
				type: 'page',
				title: text(''),
				description: text(''),
				body: { nodes: nodes.map((node) => node.id), marks: [], annotations: [] },
				...root
			},
			...Object.fromEntries(nodes.map((node) => [node.id, node]))
		}
	} as Document;
}

describe('extract_page_metadata', () => {
	it('takes the title from the highest heading, wherever it is', () => {
		const metadata = extract_page_metadata(
			page([
				{ id: 'h2', type: 'heading_2', content: text('Our story') },
				{ id: 'h1', type: 'heading_1', content: text('Magnet House') },
				{ id: 'h1_later', type: 'heading_1', content: text('Later') }
			])
		);
		expect(metadata.title).toBe('Magnet House');
	});

	it('takes the title from a heading in tabs only when there is none outside', () => {
		const tabs = { id: 'tabs_1', type: 'tabs', items: { nodes: ['tab_1'] } };
		const doc = page([tabs, { id: 'h3', type: 'heading_3', content: text('Outside') }]);
		doc.nodes.tab_1 = { id: 'tab_1', type: 'tab', label: text('Tab'), body: { nodes: ['h1'] } };
		doc.nodes.h1 = { id: 'h1', type: 'heading_1', content: text('Inside') };
		expect(extract_page_metadata(doc).title).toBe('Outside');

		doc.nodes.page_1.body.nodes = ['tabs_1'];
		expect(extract_page_metadata(doc).title).toBe('Inside');
	});

	it('shortens a long description at a word and skips text that repeats the title', () => {
		const long = `${'An open house in the countryside '.repeat(8)}for everyone.`;
		const metadata = extract_page_metadata(
			page([
				{ id: 'p1', type: 'paragraph', content: text('Magnet House') },
				{ id: 'h1', type: 'heading_1', content: text('Magnet House') },
				{ id: 'p2', type: 'paragraph', content: text(long) }
			])
		);
		const description = metadata.description ?? '';
		const kept = description.slice(0, -1);
		expect(description.length).toBeLessThanOrEqual(160);
		expect(description.endsWith('…')).toBe(true);
		// What is kept is the start of the text, ending with a whole word.
		expect(long.startsWith(kept) && long[kept.length] === ' ').toBe(true);
	});

	it('passes over small images and SVGs for the preview image', () => {
		const metadata = extract_page_metadata(
			page([
				image('logo', { width: 300, height: 300 }),
				image('svg', { src: `${'b'.repeat(64)}.svg`, mime_type: 'image/svg+xml' }),
				image('photo')
			])
		);
		expect(metadata.preview_media_node).toMatchObject({ id: 'photo' });
	});

	it('prefers what the page sets explicitly', () => {
		const doc = page([{ id: 'h1', type: 'heading_1', content: text('Derived') }, image('photo')], {
			title: text('Chosen title'),
			description: text('Chosen description'),
			image: 'chosen'
		});
		doc.nodes.chosen = image('chosen', { src: `${'c'.repeat(64)}.webp` });
		const metadata = extract_page_metadata(doc);
		expect(metadata.title).toBe('Chosen title');
		expect(metadata.description).toBe('Chosen description');
		expect(metadata.preview_media_node).toMatchObject({ id: 'chosen' });
	});
});

describe('extract_site_metadata', () => {
	it('reads the favicon from the nav', () => {
		const nav = {
			document_id: 'nav_1',
			nodes: {
				nav_1: { id: 'nav_1', type: 'nav', favicon: 'icon' },
				icon: image('icon', { width: 512, height: 512 })
			}
		} as Document;
		expect(extract_site_metadata(nav).favicon?.href).toMatch(/\/w320\.webp$/);
	});
});
