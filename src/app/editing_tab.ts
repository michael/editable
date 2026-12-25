import { browser } from '$app/env';

// This tab's id when it checks in as editing a page, one per page load, so a page that
// mounts the app again keeps it. A reload keeps it too, so its first check clears what it
// said before; it is stored only while the page unloads, so a duplicated tab gets its own.
const key = 'ew-tab';

export const editing_tab = browser ? sessionStorage.getItem(key) || crypto.randomUUID() : '';

if (browser) {
	sessionStorage.removeItem(key);
	addEventListener('pagehide', () => sessionStorage.setItem(key, editing_tab));
	addEventListener('pageshow', () => sessionStorage.removeItem(key));
}
