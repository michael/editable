<script lang="ts">
	import { setContext, type Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { fill_document_defaults, Session, Svedit, type Document } from 'svedit';
	import type { AppContext } from '#app/app_context.js';
	import { site } from '#app/client_site.js';
	import { resolve_href } from '#app/document_links.js';
	import { document_schema } from '#app/document_schema.js';
	import { node_components } from '#app/node_components.js';

	/**
	 * Takes the place of App in static builds (see vite.config.ts): shows the page with the same
	 * components, and leaves out the editor, the toolbar, and signing in.
	 */
	let {
		document: source,
		slug = null,
		can_edit = true,
		origin = null,
		document_title = null,
		languages = [],
		language = '',
		canonical_path = null,
		children
	}: {
		document: Document;
		slug?: string | null;
		can_edit?: boolean;
		origin?: string | null;
		document_title?: string | null;
		languages?: string[];
		language?: string;
		canonical_path?: string | null;
		children?: Snippet;
	} = $props();

	let doc = $derived(fill_document_defaults(source, document_schema));

	let session = $derived(new Session(document_schema, doc, { node_components } as any));

	const app: Partial<AppContext> = {
		get languages() {
			return languages;
		},
		get language() {
			return language;
		},
		get canonical_path() {
			return canonical_path;
		},
		get page_content() {
			return can_edit ? undefined : children;
		},
		get can_edit() {
			return can_edit;
		},
		get origin() {
			return origin;
		},
		get document_title() {
			return document_title;
		},
		get slug() {
			return slug;
		},
		is_new: false,
		saving: false,
		is_demo_mode: false,
		switch_language: (next_language) =>
			goto(resolve_href(page.url, site, next_language), { reset: false })
	};
	setContext('app', app);

	$effect(() => {
		document.documentElement.style.scrollBehavior = 'smooth';
	});
</script>

<div class="antialiased">
	{#key doc.document_id}
		<Svedit {session} path={[doc.document_id]} />
	{/key}
</div>
