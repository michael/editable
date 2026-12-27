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
	 * signed in, and for visitors once they ask to log in.
	 */
	let props: AppProps = $props();

	let login_requested = $state(false);
	let needs_editor = $derived(
		login_requested || (DEMO_MODE && !page.data.is_published) || !!props.user || !!props.is_new
	);
	// A published site has no server to log in to, and pages that are not documents nothing to edit.
	let can_log_in = $derived(!page.data.is_published && props.can_edit !== false && !props.user);

	let editor = $state<{ open_login: () => void }>();

	function open_login() {
		if (!can_log_in) return;
		if (editor) editor.open_login();
		else login_requested = true;
	}

	$effect(() => {
		if (login_requested) editor?.open_login();
	});

	$effect(() => login_gesture(open_login));

	function handle_keydown(event: KeyboardEvent) {
		if (needs_editor || !can_log_in || event.key.toLowerCase() !== 'e') return;
		if (event.altKey || !(event.ctrlKey || (event.metaKey && !event.shiftKey))) return;
		event.preventDefault();
		open_login();
	}
</script>

<svelte:window onkeydown={handle_keydown} />

{#if needs_editor}
	{const Editor = $derived((await import('./Editor.svelte')).default)}
	<Editor bind:this={editor} {...props} />
{:else}
	<Viewer {...props} />
{/if}
