// Pages to start from, written as EDF in src/app/page_templates by whoever builds the site:
// a <page> with its own content, without the shared banner, nav, and footer. The file name,
// such as event.edf, names the template and its root, as in <page id="event">, and the page
// title labels it. New pages can start from one, and agents read them over MCP as examples.

import { fill_document_defaults, type Document } from 'svedit';
import { parse_edf } from '#lib/edf.js';
import { document_schema } from '#app/document_schema.js';
import { extract_page_metadata } from '#app/page_metadata.js';
import nanoid from '#app/nanoid.js';

const sources = import.meta.glob('./page_templates/*.edf', {
	query: '?raw',
	import: 'default',
	eager: true
}) as Record<string, string>;

/** A template as a page document, with every value filled in. */
function parse_template(edf: string): Document {
	return fill_document_defaults(
		parse_edf(edf, document_schema, { generate_id: nanoid }),
		document_schema
	);
}

/** Every template by name, such as `event`, with its title, description, and EDF, ordered by title. */
export const page_templates = Object.entries(sources)
	.map(([path, edf]) => {
		const name = path.slice('./page_templates/'.length, -'.edf'.length);
		const { title, description } = extract_page_metadata(parse_template(edf));
		return { name, title: title || name, description, edf };
	})
	.sort((a, b) => a.title.localeCompare(b.title));

/** The template with this name as a new page document, or null if there is none. */
export function page_template_document(name: string): Document | null {
	const template = page_templates.find((template) => template.name === name);
	return template ? parse_template(template.edf) : null;
}
