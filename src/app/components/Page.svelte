<script module lang="ts">
	// Hash alignment corrects only the initial load, where the browser scrolls to the target
	// before the nav is measured. Later runs, e.g. after saving, going back, or when the editor
	// takes the viewer's place, must not scroll.
	let hash_target_aligned = false;
</script>

<script lang="ts">
	import { get_svedit_context } from '#app/svedit_context.js';
	import { get_app_context } from '#app/app_context.js';
	import { page } from '$app/state';
	import { afterNavigate } from '$app/navigation';
	import { absolute_page_url, language_alternates, markdown_path } from '#app/seo.js';
	import { site } from '#app/client_site.js';
	import { resolve_href } from '#app/document_links.js';
	import type { DocumentPath } from 'svedit';
	import type { Nodes } from '#app/document_schema.js';
	import { TextProperty, Node, NodeArrayProperty } from 'svedit';
	import Nav from './Nav.svelte';
	import Banner from './Banner.svelte';
	import Footer from './Footer.svelte';
	import MediaProperty from './MediaProperty.svelte';
	import Media from './Media.svelte';
	import { extract_page_metadata, get_social_image } from '#app/page_metadata.js';
	import TableOfContents, { type TocEntry } from './TableOfContents.svelte';

	const svedit = get_svedit_context();
	const app = get_app_context();
	let { path }: { path: DocumentPath } = $props();
	let nav_wrapper_ref: HTMLDivElement | undefined = $state();
	let nav_height = $state(0);
	let head_metadata = $derived(extract_page_metadata(svedit.session.doc));
	// A copy keeps its original's title until edited, so its tab says it is a copy.
	let page_title = $derived(
		app.document_title ??
			(app.copy_of && head_metadata.title === app.copy_of
				? `Copy of ${app.copy_of}`
				: head_metadata.title || 'Untitled page')
	);
	let page_image: Nodes['image'] = $derived(svedit.session.get([...path, 'image']));
	let page_image_is_svg = $derived(
		page_image?.mime_type
			? page_image.mime_type === 'image/svg+xml'
			: page_image?.src?.toLowerCase().endsWith('.svg')
	);
	let canonical_path = $derived(app.canonical_path ?? (app.slug ? `/${app.slug}` : '/'));
	let canonical_url = $derived(
		app.origin && !app.is_new && page.status < 400 ? absolute_page_url(canonical_path, site) : null
	);
	let alternates = $derived(
		canonical_url && app.can_edit ? language_alternates(canonical_path, app.languages) : []
	);
	// Pages with a body of their own are served as Markdown, like their HTML.
	let markdown_href = $derived(
		!app.is_new && !app.page_content && page.status < 400
			? resolve_href(markdown_path(canonical_path, app.languages), site)
			: null
	);
	let social_image = $derived(get_social_image(head_metadata.preview_media_node));
	// The image a shared link shows when none is chosen, cropped as services crop it.
	let auto_image = $derived(
		social_image ? { ...head_metadata.preview_media_node!, object_fit: 'cover' } : null
	);
	let social_image_url = $derived(
		social_image ? `${app.origin || ''}${resolve_href(social_image.url, site)}` : null
	);
	let toc_source = $derived.by(() => {
		const body_node_ids = svedit.session.get([...path, 'body'])?.nodes || [];

		for (let body_index = 0; body_index < Math.min(body_node_ids.length, 3); body_index++) {
			const body_node = svedit.session.get([...path, 'body', body_index]);
			if (body_node?.type !== 'listing' && body_node?.type !== 'descriptive_listing') continue;

			const entries: TocEntry[] = [];
			for (let item_index = 0; item_index < body_node.items.nodes.length; item_index++) {
				const item = svedit.session.get([...path, 'body', body_index, 'items', item_index]);
				if (!item?.href) continue;
				entries.push({
					href: item.href,
					title: item.title?.content?.trim() || item.href
				});
			}

			if (entries.length > 3) return { source_node_id: body_node.id, entries };
		}

		return null;
	});

	function get_hash_target() {
		const target_id = window.location.hash.slice(1);
		return target_id ? document.getElementById(decodeURIComponent(target_id)) : null;
	}

	// A link into a closed <details>, such as an FAQ answer, or to a block wrapped around one, such
	// as an FAQ item, opens it. Browsers do so themselves only for targets in the hidden content.
	function open_hash_target() {
		const target = get_hash_target();
		if (svedit.editable || !target) return;
		let details =
			target.querySelector<HTMLDetailsElement>(':scope > details') ?? target.closest('details');
		while (details) {
			details.open = true;
			details = details.parentElement?.closest('details') ?? null;
		}
	}
	afterNavigate(open_hash_target);

	// The nav is sticky, so offset anchor scrolls (e.g. /manual#quickstart)
	// by twice the nav height to prevent content from being covered and leave some space.
	// The offset is a scroll margin on body anchor targets rather than document-level
	// scroll padding: padding marks the nav area as obscured, so the browser scrolls
	// the page up while you drag a text selection inside the nav.
	// Editing does not need hash-target alignment or anchor offsets.
	$effect(() => {
		const el = nav_wrapper_ref;
		if (!el || svedit.editable) return;

		const update_nav_height = () => {
			nav_height = el.offsetHeight;
		};
		const align_hash_target = () => {
			const target = get_hash_target();
			if (!target) return;

			open_hash_target();
			// Scroll containers, such as a carousel, bring the target into view too, which the
			// browser's early scroll can miss while they still lay out.
			target.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });

			const offset = target.getBoundingClientRect().top - 2 * el.offsetHeight;
			if (Math.abs(offset) > 1) window.scrollBy(0, offset);
		};

		update_nav_height();
		const frame_id = requestAnimationFrame(() => {
			update_nav_height();
			if (hash_target_aligned) return;
			hash_target_aligned = true;
			align_hash_target();
		});

		const observer = new ResizeObserver(update_nav_height);
		observer.observe(el);

		return () => {
			cancelAnimationFrame(frame_id);
			observer.disconnect();
			nav_height = 0;
		};
	});
</script>

<svelte:window onhashchange={open_hash_target} />

<svelte:head>
	<title>{page_title}</title>
	{#if head_metadata.description}
		<meta name="description" content={head_metadata.description} />
		<meta property="og:description" content={head_metadata.description} />
		<meta name="twitter:description" content={head_metadata.description} />
	{/if}
	<meta property="og:title" content={page_title} />
	<meta property="og:type" content="website" />
	{#if canonical_url}
		<link rel="canonical" href={canonical_url} />
		<meta property="og:url" content={canonical_url} />
		{#each alternates as alternate (alternate.language)}
			<link
				rel="alternate"
				hreflang={alternate.language}
				href={absolute_page_url(alternate.path, site)}
			/>
		{/each}
	{/if}
	{#if markdown_href}
		<link rel="alternate" type="text/markdown" href={markdown_href} />
	{/if}
	<meta name="twitter:card" content={social_image_url ? 'summary_large_image' : 'summary'} />
	<meta name="twitter:title" content={page_title} />
	{#if social_image_url && social_image}
		<meta property="og:image" content={social_image_url} />
		{#if social_image.width && social_image.height}
			<meta property="og:image:width" content={String(social_image.width)} />
			<meta property="og:image:height" content={String(social_image.height)} />
		{/if}
		{#if social_image.alt}
			<meta property="og:image:alt" content={social_image.alt} />
		{/if}
		<meta name="twitter:image" content={social_image_url} />
	{/if}
</svelte:head>

<Node {path}>
	<div class="page flex min-h-screen flex-col [--row:0]">
		<!-- The banner sits outside the sticky nav wrapper so it scrolls away in view mode. -->
		<Banner path={[...path, 'banner']} />
		<!-- Sticky only in view mode: Svedit's selection overlays can't sit both above
		and below a sticky nav, so while editing it scrolls with the page. -->
		<div
			bind:this={nav_wrapper_ref}
			class="bg-(--background) text-(--foreground) {svedit.editable ? '' : 'sticky top-0 z-40'}"
		>
			<Nav path={[...path, 'nav']} />
		</div>
		{#if !svedit.editable && toc_source}
			<TableOfContents
				source_node_id={toc_source.source_node_id}
				entries={toc_source.entries}
				{nav_height}
			/>
		{/if}
		<main
			class="grow **:[[id]]:scroll-mt-(--ew-anchor-offset)"
			style="anchor-name: --page-body; --node-caret-boundary: --page-body;"
			style:--ew-anchor-offset="{2 * nav_height}px"
		>
			{#if !svedit.editable && app.page_content}
				<!-- A route's own content may hold form fields: keep their typing from the canvas,
				which would take it as document text. Remove once Svedit lets form fields
				edit themselves (form-fields-in-canvas). -->
				<div
					class="contents"
					onbeforeinput={(event) => event.stopPropagation()}
					oncompositionstart={(event) => event.stopPropagation()}
					oncompositionend={(event) => event.stopPropagation()}
				>
					{@render app.page_content()}
				</div>
			{:else}
				<NodeArrayProperty class="body-node-array" path={[...path, 'body']} />
			{/if}
		</main>
		<div class="text-(--foreground)">
			<Footer path={[...path, 'footer']} />
		</div>
		{#if svedit.editable}
			<div class="border-t border-(--stroke) bg-(--muted) text-(--foreground)">
				<div class="mx-auto max-w-xl">
					<div class="px-5 py-24 sm:px-7">
						<!-- The page as a shared link shows it. Empty fields show what the page provides
						instead, faded, until they are filled in. -->
						<div class="grid w-full grid-cols-[minmax(0,1fr)_4rem] items-start gap-6">
							<div
								class="min-w-0 overflow-hidden rounded-(--image-border-radius) border border-(--stroke) bg-(--background)"
							>
								<div class="relative aspect-1200/630 border-b border-(--stroke)">
									<MediaProperty path={[...path, 'image']} />
									{#if !page_image?.src && auto_image}
										<div
											contenteditable="false"
											class="pointer-events-none absolute inset-0 opacity-50"
										>
											<Media node={auto_image} />
										</div>
									{/if}
								</div>
								<div class="flex flex-col gap-1 p-4">
									<span contenteditable="false" class="text-xs text-(--muted-foreground)">
										{page.url.host}
									</span>
									<TextProperty
										path={[...path, 'title']}
										placeholder={head_metadata.title || 'Page title'}
										class="block body-base font-medium"
									/>
									<TextProperty
										path={[...path, 'description']}
										placeholder={head_metadata.description ||
											'Write a clear summary of this page for search results. Explain what people will find here in 1–2 sentences. Aim for specific, human-readable copy rather than keywords.'}
										class="block body-sm text-(--muted-foreground)"
									/>
								</div>
							</div>
							<div class="flex flex-col items-center gap-2">
								<div class="aspect-square w-16">
									<MediaProperty path={[...path, 'nav', 'favicon']} />
								</div>
								<span contenteditable="false" class="text-center text-xs text-(--muted-foreground)">
									Site icon
								</span>
							</div>
							{#if page_image_is_svg}
								<p
									contenteditable="false"
									role="alert"
									class="col-span-2 self-start body-sm text-(--editing)"
								>
									This SVG won’t work as a page preview on Google, WhatsApp, and other services. Use
									a PNG, JPEG, or WebP instead.
								</p>
							{/if}
						</div>
						{#if page.data.license_hint}
							<p
								contenteditable="false"
								class="mt-10 border border-(--stroke) bg-(--background) px-3 py-1 text-center text-sm leading-5 text-balance text-(--muted-foreground)"
							>
								Editable is free for non-commercial use, otherwise
								<a
									class="underline hover:text-(--foreground)"
									href="https://editable.website/#pricing"
									target="_blank"
									rel="noopener"
								>
									get a license
								</a>.
							</p>
						{/if}
					</div>
				</div>
			</div>
		{/if}
	</div>
</Node>

<style>
	/* The page body's gap lines and caret stop 0.5rem short of the screen edges, right where the 8px
	corners of a selected block end, so the corners run on into the dashed line and leave the section
	bracket ends uncovered. Gaps inside blocks keep Svedit's small inset, so they line up with the
	content. */
	:global(.body-node-array > .gap-marker) {
		--node-caret-marker-inset: 0.5rem;
	}
</style>
