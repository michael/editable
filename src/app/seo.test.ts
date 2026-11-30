import { expect, it } from 'vitest';
import { absolute_page_url, language_alternates, markdown_path } from './seo.js';

it('produces reciprocal language alternatives and the original-language fallback', () => {
	const expected = [
		{ language: 'en', path: '/about' },
		{ language: 'es', path: '/es/about' },
		{ language: 'de', path: '/de/about' },
		{ language: 'x-default', path: '/about' }
	];
	for (const path of ['/about', '/es/about', '/de/about'])
		expect(language_alternates(path, ['en', 'es', 'de'])).toEqual(expected);
	expect(language_alternates('/es', ['en', 'es'])).toEqual([
		{ language: 'en', path: '/' },
		{ language: 'es', path: '/es' },
		{ language: 'x-default', path: '/' }
	]);
	expect(language_alternates('/about', [])).toEqual([]);
});

it('normalizes the configured origin without retaining its path, query, or fragment', () => {
	expect(
		absolute_page_url('/es/about', {
			origin: 'https://example.com/ignored?preview=1#fragment',
			base: ''
		})
	).toBe('https://example.com/es/about');
	expect(absolute_page_url('/', { origin: 'https://example.com/', base: '' })).toBe(
		'https://example.com/'
	);
});

it('serves Markdown next to each page, and at index.md for home pages', () => {
	expect(markdown_path('/', [])).toBe('/index.md');
	expect(markdown_path('/about', [])).toBe('/about.md');
	expect(markdown_path('/de', ['en', 'de'])).toBe('/de/index.md');
	expect(markdown_path('/de/about', ['en', 'de'])).toBe('/de/about.md');
});
