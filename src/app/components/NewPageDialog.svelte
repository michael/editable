<script lang="ts">
	import { site } from '#app/client_site.js';
	import { resolve_href } from '#app/document_links.js';

	let {
		templates,
		onclose
	}: {
		/** The templates in src/app/page_templates a new page can start from. */
		templates: { name: string; title: string; description: string | null }[];
		onclose: () => void;
	} = $props();
</script>

<!-- Shown only while open, so it opens as it mounts. -->
<dialog
	{@attach (dialog) => dialog.showModal()}
	class="m-0 h-screen max-h-none w-screen max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-(--foreground)/10 focus-visible:outline-none"
	aria-labelledby="ew-new-page-title"
	oncancel={(event) => {
		event.preventDefault();
		onclose();
	}}
	onclick={(event) => {
		if (event.target === event.currentTarget) onclose();
	}}
>
	<div
		class="fixed top-1/2 left-1/2 flex max-h-[calc(100dvh-2.5rem)] w-[min(40rem,calc(100vw-2.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-6 overflow-y-auto rounded-[min(1.5rem,var(--button-border-radius))] border border-(--stroke) bg-(--background) px-6 py-8 text-(--foreground) sm:p-10"
	>
		<h2 id="ew-new-page-title" class="m-0 display-5">New page</h2>

		<!-- Focused first, so Enter right after Ctrl+Shift+N still starts a blank page. -->
		<!-- svelte-ignore a11y_autofocus -->
		<a
			class="flex items-center gap-4 rounded-[min(1rem,var(--button-border-radius))] border border-(--editing) bg-(--editing-muted) p-4 text-(--foreground) no-underline transition-colors hover:bg-(--editing)/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing)"
			href={resolve_href('/new', site)}
			onclick={onclose}
			autofocus
		>
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-[min(0.75rem,var(--button-border-radius))] bg-(--editing) text-(--editing-foreground)"
			>
				<svg class="size-5" viewBox="0 0 15 15" fill="none" aria-hidden="true">
					<path d="M7.5 3V12M3 7.5H12" stroke="currentColor" stroke-linecap="square" />
				</svg>
			</span>
			<span class="flex flex-col">
				<span class="body-base font-medium">Blank page</span>
				<span class="body-sm text-(--muted-foreground)">Start from nothing and add blocks.</span>
			</span>
		</a>

		<section class="flex flex-col gap-3" aria-labelledby="ew-new-page-templates">
			<h3 id="ew-new-page-templates" class="m-0 body-sm font-medium text-(--muted-foreground)">
				Or start from a template
			</h3>
			<div class="grid gap-3 sm:grid-cols-2">
				{#each templates as template (template.name)}
					<a
						class="flex flex-col gap-1 rounded-[min(1rem,var(--button-border-radius))] border border-(--stroke) p-4 text-(--foreground) no-underline transition-colors hover:bg-(--muted) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) active:bg-(--foreground)/10"
						href="{resolve_href('/new', site)}?template={encodeURIComponent(template.name)}"
						onclick={onclose}
					>
						<span class="body-base font-medium">{template.title}</span>
						{#if template.description}
							<span class="line-clamp-3 body-sm text-(--muted-foreground)"
								>{template.description}</span
							>
						{/if}
					</a>
				{/each}
			</div>
		</section>

		<div class="flex justify-end">
			<button
				type="button"
				class="inline-flex h-9 shrink-0 items-center justify-center rounded-(--button-border-radius) border border-(--stroke) bg-(--background) px-5 text-sm leading-5 whitespace-nowrap text-(--foreground) transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-(--muted) enabled:active:bg-(--foreground)/10 sm:h-11.5"
				onclick={onclose}>Cancel</button
			>
		</div>
	</div>
</dialog>
