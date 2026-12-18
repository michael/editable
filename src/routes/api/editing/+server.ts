import { require_editor } from '#lib/server/auth.js';
import { check_in_editing } from '#app/server_editing.js';
import type { RequestHandler } from './$types';

// A tab that closes while editing checks out here, by itself and through the tabs beside it.
export const POST: RequestHandler = async ({ request, locals }) => {
	require_editor(locals);
	const { tab } = await request.json().catch(() => ({}));
	if (typeof tab === 'string') check_in_editing('', tab, false);
	return new Response(null, { status: 204 });
};
