import { describe, expect, it } from 'vitest';
import type { DocumentNode } from 'svedit';
import {
	add_anchor_rename,
	is_anchor_name,
	rename_anchor,
	rename_anchors_in_links
} from './anchor_renames.js';

describe('anchor renames', () => {
	it('tells names from generated ids', () => {
		expect(is_anchor_name('main-space')).toBe(true);
		expect(is_anchor_name('mAnWESNCNDWdwgqWynunGjf')).toBe(false);
		expect(is_anchor_name('2-rooms')).toBe(false);
		expect(is_anchor_name('main--space')).toBe(false);
	});

	it('chains a block renamed twice and drops a rename back', () => {
		let renames = add_anchor_rename([], { from: 'a', to: 'b' });
		renames = add_anchor_rename(renames, { from: 'b', to: 'c' });
		expect(renames).toEqual([
			{ from: 'a', to: 'c' },
			{ from: 'b', to: 'c' }
		]);
		expect(add_anchor_rename(renames, { from: 'c', to: 'a' })).toEqual([
			{ from: 'b', to: 'a' },
			{ from: 'c', to: 'a' }
		]);
	});

	it('renames only a whole matching fragment', () => {
		const renames = [{ from: 'rooms', to: 'cozy-rooms' }];
		expect(rename_anchor('/about?x=1#rooms', renames)).toBe('/about?x=1#cozy-rooms');
		expect(rename_anchor('#rooms', renames)).toBe('#cozy-rooms');
		expect(rename_anchor('/about#rooms-2', renames)).toBe('/about#rooms-2');
		expect(rename_anchor('/about', renames)).toBe('/about');
	});

	it('follows links to the home page through / and its language roots', () => {
		const nodes: Record<string, DocumentNode> = {
			home: { id: 'home', type: 'button', href: '/#rooms' },
			german_home: { id: 'german_home', type: 'button', href: '/de#rooms' },
			other: { id: 'other', type: 'button', href: '/about#rooms' }
		};
		const changed = rename_anchors_in_links(
			nodes,
			[{ from: 'rooms', to: 'cozy-rooms' }],
			{ slugs: new Set(), is_home: true },
			['en', 'de']
		);
		expect(changed).toBe(true);
		expect(nodes.home.href).toBe('/#cozy-rooms');
		expect(nodes.german_home.href).toBe('/de#cozy-rooms');
		expect(nodes.other.href).toBe('/about#rooms');
	});
});
