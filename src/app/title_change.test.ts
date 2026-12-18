import { describe, expect, it } from 'vitest';
import { suggest_slug } from './title_change.js';
import type { Document } from 'svedit';

const text = (content: string) => ({ content, marks: [], annotations: [] });

function page(title: string, heading: string): Document {
	return {
		document_id: 'page_1',
		nodes: {
			page_1: {
				id: 'page_1',
				type: 'page',
				title: text(title),
				description: text(''),
				body: { nodes: ['h1'], marks: [], annotations: [] }
			},
			h1: { id: 'h1', type: 'heading_1', content: text(heading) }
		}
	} as Document;
}

describe('suggest_slug', () => {
	it('suggests a slug when a title changes', () => {
		expect(suggest_slug(page('', 'Venezuela'), page('', 'Bali'), 'venezuela')).toEqual({
			slug: 'bali',
			stale_title: null
		});
		expect(suggest_slug(page('', 'Bali'), page('', 'Our trip to Bali'), 'bali')?.slug).toBe(
			'our-trip-to-bali'
		);
	});

	it('follows a change to the page title', () => {
		expect(suggest_slug(page('Venezuela', 'Hola'), page('Bali', 'Hola'), 'venezuela')).toEqual({
			slug: 'bali',
			stale_title: null
		});
	});

	it('looks at the heading when the page has a title of its own, which is then stale', () => {
		const saved = page('Foo', 'Building with Venezuela');
		expect(
			suggest_slug(saved, page('Foo', 'Building with Kongo'), 'building-with-venezuela')
		).toEqual({ slug: 'building-with-kongo', stale_title: 'Foo' });
	});

	it('follows the page title, never stale, when the edit changed it too', () => {
		const saved = page('Foo', 'Venezuela');
		expect(suggest_slug(saved, page('Bar', 'Bali'), 'venezuela')).toEqual({
			slug: 'bar',
			stale_title: null
		});
	});

	it('asks for a URL chosen apart from the title too', () => {
		expect(suggest_slug(page('', 'Who we are'), page('', 'Who we were'), 'about')?.slug).toBe(
			'who-we-were'
		);
	});

	it('asks nothing when the title stays, whatever the URL', () => {
		expect(suggest_slug(page('', 'Who we are'), page('', 'Who we are'), 'about')).toBe(null);
	});

	it('suggests nothing when no title changed, or its URL stays the same', () => {
		expect(suggest_slug(page('', 'Bali'), page('', 'Bali'), 'bali')).toBe(null);
		expect(suggest_slug(page('', 'Bali'), page('', 'BALI!'), 'bali')).toBe(null);
	});
});
