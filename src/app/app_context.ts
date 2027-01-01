import { getContext, type Snippet } from 'svelte';

/** App state and handlers provided by Editor.svelte, and by Viewer.svelte as far as viewing needs it. */
export type AppContext = {
	readonly allow_structural_changes: boolean;
	readonly languages: string[];
	readonly language: string;
	readonly saving: boolean;
	readonly canonical_path: string | null;
	switch_language: (language: string) => Promise<void>;
	/** Optional body for read-only routes using the shared site layout. */
	readonly page_content?: Snippet;
	readonly can_edit: boolean;
	readonly is_demo_mode: boolean;
	readonly is_signed_in: boolean;
	readonly is_editor: boolean;
	readonly origin: string | null;
	readonly document_title: string | null;
	readonly slug: string | null;
	readonly is_new: boolean;
	/** True while the site is being published, when nothing can be changed. */
	readonly publishing?: boolean;
	/** True while editing a page someone else saved meanwhile: it can no longer be saved. */
	readonly outdated?: boolean;
	readonly editing_elsewhere?: boolean;
	/** The title of the page an unsaved copy was made from, if it has one. */
	readonly copy_of?: string | null;
	auth_dialog_open: boolean;
	edit_for_fun: () => void;
	handle_auth_success: () => Promise<void>;
};

/**
 * Typed accessor for the app context. Use inside components rendered under
 * App.svelte instead of `getContext('app')`.
 */
export function get_app_context(): AppContext {
	return getContext('app') as AppContext;
}
