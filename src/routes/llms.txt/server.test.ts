import { expect, it, vi } from 'vitest';

vi.mock('$app/env/private', () => ({
	ORIGIN: 'https://example.com',
	LANGUAGES: 'en'
}));
vi.mock('#app/page_browser_data.js', () => ({
	get_llms_pages: async () => [
		{ title: 'Home', description: 'Houses\nfor bees', path: '/' },
		{ title: 'About', description: null, path: '/about' }
	]
}));
vi.mock('#app/server_documents.js', () => ({
	get_home_page_id_from_db: async () => 'home',
	get_doc_from_db: async () => ({
		document_id: 'home',
		nodes: {
			home: {
				id: 'home',
				type: 'page',
				title: { content: 'Magnet House' },
				description: { content: 'Houses for bees' }
			}
		}
	})
}));

import { GET } from './+server.js';

it('lists the pages by their Markdown versions', async () => {
	const response = await (GET as any)({});
	expect(response.headers.get('content-type')).toBe('text/plain; charset=utf-8');
	expect(await response.text()).toBe(
		'# Magnet House\n\n> Houses for bees\n\n## Pages\n\n' +
			'- [Home](https://example.com/index.md): Houses for bees\n' +
			'- [About](https://example.com/about.md)\n'
	);
});
