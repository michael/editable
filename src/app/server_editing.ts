// The page each tab is editing, since when, and when it last checked in. Kept in memory: a
// restart or another server instance only means a missed notice until the next check.
const editing = new Map<string, { page: string; since: number; seen: number }>();

// Longer than the 30 s check, which hidden tabs may slow to once a minute.
const expires_after = 150_000;

/**
 * Records whether a tab is editing a page, and tells whether another tab started editing it
 * first: that one keeps it, and later ones are asked to wait. A tab edits one page at a time,
 * so any check-in replaces what it said before, even for another page. A tab that closed
 * without saying so drops out once it stops checking in.
 */
export function check_in_editing(page: string, tab: string, is_editing: boolean, now = Date.now()) {
	for (const [id, entry] of editing) if (now - entry.seen > expires_after) editing.delete(id);
	if (!is_editing) {
		editing.delete(tab);
		return false;
	}
	const before = editing.get(tab);
	const since = before?.page === page ? before.since : now;
	editing.set(tab, { page, since, seen: now });
	for (const [id, entry] of editing)
		if (id !== tab && entry.page === page && entry.since < since) return true;
	return false;
}
