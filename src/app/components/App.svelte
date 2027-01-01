<script module lang="ts">
	import type { Snippet } from 'svelte';

	export type AppProps = {
		document: any;
		slug?: string | null;
		is_new?: boolean;
		/** Whoever is signed in, or null. */
		user?: Record<string, unknown> | null;
		/** Whether the signed-in user may edit the site. */
		is_editor?: boolean;
		can_edit?: boolean;
		origin?: string | null;
		document_title?: string | null;
		/** The title of the page a new page copies, for /new?from=. */
		copy_of?: string | null;
		languages?: string[];
		language?: string;
		translation_revision?: string;
		/** The version of each document the page combines, as loaded. */
		versions?: Record<string, string> | null;
		canonical_path?: string | null;
		children?: Snippet;
	};
</script>

<script lang="ts">
	import { DEMO_MODE } from '$app/env/public';
	import { page } from '$app/state';
	import { login_gesture } from '#app/login_gesture.js';
	import Viewer from './Viewer.svelte';

	/**
	 * A page of the site. Visitors get only the page. The editor around it is loaded for whoever is
	 * signed in, for visitors once they ask to log in, and for a route's own content, which would
	 * lose its state if the editor took the viewer's place later.
	 */
	let props: AppProps = $props();

	let login_requested = $state(false);
	let needs_editor = $derived(
		login_requested ||
			!!props.user ||
			!!props.is_new ||
			// A published site has no server to log in to.
			(!page.data.is_published && (DEMO_MODE || !!props.children))
	);
	// Pages that are not documents have nothing to edit.
	let can_log_in = $derived(!needs_editor && !page.data.is_published && props.can_edit !== false);

	async function open_login() {
		try {
			await import('./Editor.svelte');
			login_requested = true;
		} catch {
			// The site was deployed again since this page was loaded.
			location.reload();
		}
	}

	// Once the editor is there, it listens itself.
	$effect(() => {
		if (can_log_in) return login_gesture(open_login);
	});

	function handle_keydown(event: KeyboardEvent) {
		if (!can_log_in || event.key.toLowerCase() !== 'e') return;
		if (event.altKey || !(event.ctrlKey || (event.metaKey && !event.shiftKey))) return;
		event.preventDefault();
		void open_login();
	}
</script>

<svelte:window onkeydown={handle_keydown} />

{#if needs_editor}
	{const Editor = $derived((await import('./Editor.svelte')).default)}
	<Editor {...props} {login_requested} />
{:else}
	<Viewer {...props} />
{/if}
