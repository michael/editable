// Tabs editing each page, with when they last checked in. Kept in memory: a restart
// or another server instance only means a missed notice until the next check.
const editing = new Map<string, Map<string, number>>();

// Longer than the 30 s check, which hidden tabs may slow to once a minute.
const expires_after = 150_000;

/**
 * Records whether a tab is editing a page, and tells whether another tab is.
 * A tab that closed without saying so drops out once it stops checking in.
 */
export function check_in_editing(page: string, tab: string, is_editing: boolean, now = Date.now()) {
	const tabs = editing.get(page) ?? new Map<string, number>();
	for (const [id, seen] of tabs) if (now - seen > expires_after) tabs.delete(id);
	if (is_editing) tabs.set(tab, now);
	else tabs.delete(tab);
	if (tabs.size > 0) editing.set(page, tabs);
	else editing.delete(page);
	return [...tabs.keys()].some((id) => id !== tab);
}
