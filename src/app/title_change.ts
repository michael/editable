import slugify from 'slugify';
import { extract_page_metadata } from '#app/page_metadata.js';
import type { Document } from 'svedit';

const to_slug = (text: string) => slugify(text, { lower: true, strict: true, trim: true });

/**
 * The slug to suggest when an edit changed a title, the page's own or its top
 * heading, unless the URL already is that title's slug.
 *
 * stale_title is the page's own title when only the heading changed: it would
 * otherwise keep naming the page as before.
 */
export function suggest_slug(
	saved: Document,
	edited: Document,
	slug: string
): { slug: string; stale_title: string | null } | null {
	const before = extract_page_metadata(saved);
	const after = extract_page_metadata(edited);
	for (const key of ['explicit_title', 'heading_title'] as const) {
		if (after[key] === before[key]) continue;
		const suggestion = to_slug(after[key]);
		if (!suggestion || suggestion === slug) continue;
		const own_title_kept =
			key === 'heading_title' && after.explicit_title === before.explicit_title;
		return { slug: suggestion, stale_title: own_title_kept ? after.explicit_title || null : null };
	}
	return null;
}
