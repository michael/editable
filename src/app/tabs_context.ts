import { createContext } from 'svelte';

/** What a Tabs block shares with its tabs. */
export type TabsContext = {
	/** The id of the tab whose body shows. */
	readonly active_id: string | undefined;
	/** Shows a tab, and puts it in the address bar, so the page's link leads to it. */
	open: (id: string) => void;
	/** Opens and focuses the next (1) or previous (-1) tab. */
	step: (by: number) => void;
};

export const [get_tabs, set_tabs] = createContext<TabsContext>();
