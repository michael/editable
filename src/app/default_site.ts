// Default content for a new site, written as EDF in src/app/default_site:
// banner.edf, nav.edf, and footer.edf are the shared documents, and every
// other file is a page named by its slug, with index.edf the home page.
// Ids are optional: elements without one get a fresh id, and so does each page.

import { fill_document_defaults, type Document } from 'svedit';
import { parse_edf } from '#lib/edf.js';
import { document_schema } from '#app/document_schema.js';
import nanoid from '#app/nanoid.js';

const sources = import.meta.glob('./default_site/*.edf', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

function parse(name: string): Document {
	const source = sources[`./default_site/${name}.edf`];
	if (source === undefined) throw new Error(`src/app/default_site/${name}.edf is missing.`);
	return fill_document_defaults(
		parse_edf(source, document_schema, { generate_id: nanoid }),
		document_schema
	);
}

/** A page with a fresh document id: the id in its file only names it there. */
function parse_page(name: string): Document {
	const { document_id, nodes } = parse(name);
	const id = nanoid();
	const { [document_id]: root, ...rest } = nodes;
	return { document_id: id, nodes: { ...rest, [id]: { ...root, id } } };
}

const SHARED = ['banner', 'nav', 'footer'];

export const default_banner_document = parse('banner');
export const default_nav_document = parse('nav');
export const default_footer_document = parse('footer');

/** Every default page with its slug, the home page first and without one. */
export const default_pages = Object.keys(sources)
	.map((path) => path.slice('./default_site/'.length, -'.edf'.length))
	.filter((name) => !SHARED.includes(name))
	.sort((a, b) => Number(b === 'index') - Number(a === 'index'))
	.map((name) => ({ slug: name === 'index' ? null : name, document: parse_page(name) }));

if (default_pages[0]?.slug !== null) throw new Error('src/app/default_site/index.edf is missing.');

export const default_page_document = default_pages[0].document;
