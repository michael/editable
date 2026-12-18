import { describe, expect, it } from 'vitest';
import { changed_documents } from './document_changes.js';
import type { Document } from 'svedit';

const text = (content: string) => ({ content, marks: [], annotations: [] });

function page(title: string, nav_label: string): Document {
	return {
		document_id: 'page',
		nodes: {
			page: { id: 'page', type: 'page', title: text(title), nav: 'nav' },
			nav: { id: 'nav', type: 'nav', label: text(nav_label) }
		}
	} as unknown as Document;
}

describe('changed_documents', () => {
	it('names only the documents an edit changed', () => {
		expect(changed_documents(page('A', 'N'), page('B', 'N'))).toEqual(['page']);
		expect(changed_documents(page('A', 'N'), page('A', 'M'))).toEqual(['nav']);
		expect(changed_documents(page('A', 'N'), page('B', 'M'))).toEqual(['page', 'nav']);
	});

	it('ignores the order of keys', () => {
		const reordered = page('A', 'N');
		reordered.nodes.page = { nav: 'nav', title: text('A'), type: 'page', id: 'page' };
		expect(changed_documents(page('A', 'N'), reordered)).toEqual([]);
	});
});
