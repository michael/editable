<script lang="ts">
	import { site } from '#app/client_site.js';

	let {
		change = null,
		onanswer,
		onclose
	}: {
		/**
		 * The page's URL and the one its new title suggests; slug is null for a
		 * page that is about to be created. null while closed.
		 */
		change?: { slug: string | null; suggested_slug: string } | null;
		/** Saves with the given slug; resolves to an error message, if any. */
		onanswer: (slug: string) => Promise<string | null>;
		/** Only Cancel closes the dialog, so the choice is never skipped by accident. */
		onclose: () => void;
	} = $props();

	let dialog_ref = $state<HTMLDialogElement>();
	// All start over with each change the dialog is opened for.
	let new_slug = $derived(change?.suggested_slug ?? '');
	let keep = $derived(!change);
	let error = $derived.by(() => {
		void change;
		return '';
	});
	let saving = $state(false);

	$effect(() => {
		if (change && dialog_ref && !dialog_ref.open) dialog_ref.showModal();
		else if (!change && dialog_ref?.open) dialog_ref.close();
	});

	async function answer(slug: string) {
		saving = true;
		error = (await onanswer(slug)) ?? '';
		saving = false;
	}
</script>

<dialog
	bind:this={dialog_ref}
	class="m-0 h-screen max-h-none w-screen max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-(--foreground)/10 focus-visible:outline-none"
	aria-labelledby="ew-url-change-title"
	oncancel={(event) => event.preventDefault()}
>
	{#if change}
		<form
			class="fixed top-1/2 left-1/2 flex max-h-[calc(100dvh-2.5rem)] w-[min(32rem,calc(100vw-2.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-6 overflow-y-auto rounded-[min(1.5rem,var(--button-border-radius))] border border-(--stroke) bg-(--background) px-6 py-8 text-(--foreground) sm:p-10"
			onsubmit={(event) => {
				event.preventDefault();
				void answer(keep && change.slug !== null ? change.slug : new_slug);
			}}
		>
			<h2 id="ew-url-change-title" class="m-0 display-5">
				{change.slug === null ? 'Create a new page' : 'Title changed. Change URL too?'}
			</h2>
			{#if change.slug === null}
				<!-- The slug moves to its own line when a long address leaves too little room. -->
				<label class="flex flex-wrap items-baseline text-base">
					<span class="font-mono wrap-anywhere text-(--muted-foreground)">
						{site.origin.replace(/^https?:\/\//, '')}{site.base}/
					</span><input
						type="text"
						bind:value={new_slug}
						class="min-w-40 flex-1 border-0 border-b border-(--stroke) bg-transparent p-0 font-mono text-base text-inherit outline-none focus:border-(--editing) focus:ring-0"
						aria-label="Page URL"
					/>
				</label>
			{:else}
				<div class="flex flex-col gap-3 text-base" role="radiogroup" aria-label="Page URL">
					<label
						class={[
							'flex cursor-pointer items-center gap-3',
							keep ? 'text-(--foreground)' : 'text-(--muted-foreground)'
						]}
					>
						<input
							type="radio"
							bind:group={keep}
							value={true}
							class="m-0 size-4 shrink-0 cursor-pointer border-(--stroke) text-(--editing) focus:ring-(--editing)"
						/>
						<span class="wrap-anywhere">
							No, keep <span class="font-mono">/{change.slug}</span>
						</span>
					</label>
					<label
						class={[
							'flex cursor-pointer items-center gap-3',
							keep ? 'text-(--muted-foreground)' : 'text-(--foreground)'
						]}
					>
						<input
							type="radio"
							bind:group={keep}
							value={false}
							class="m-0 size-4 shrink-0 cursor-pointer border-(--stroke) text-(--editing) focus:ring-(--editing)"
						/>
						<span class="flex min-w-0 flex-1 items-baseline">
							<span class="shrink-0 whitespace-pre">Yes, change to </span>
							<span class="font-mono">/</span><input
								type="text"
								bind:value={new_slug}
								onfocus={() => (keep = false)}
								class="min-w-0 flex-1 border-0 border-b border-(--stroke) bg-transparent p-0 font-mono text-base text-inherit outline-none focus:border-(--editing) focus:ring-0"
								aria-label="New URL"
							/>
						</span>
					</label>
				</div>
			{/if}
			{#if error}
				<p class="m-0 text-sm text-[color-mix(in_oklch,red_65%,var(--foreground))]" role="alert">
					{error}
				</p>
			{/if}
			<div class="flex flex-wrap items-center justify-end gap-3">
				<button
					type="button"
					class="inline-flex h-9 shrink-0 items-center justify-center rounded-(--button-border-radius) border border-(--stroke) bg-(--background) px-5 text-sm leading-5 whitespace-nowrap text-(--foreground) transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-(--muted) enabled:active:bg-(--foreground)/10 disabled:cursor-default disabled:opacity-40 sm:h-11.5"
					disabled={saving}
					onclick={onclose}
				>
					Cancel
				</button>
				<!-- The dialog focuses Save when it opens, so Enter confirms the suggestion. -->
				<!-- svelte-ignore a11y_autofocus -->
				<button
					type="submit"
					autofocus
					class="inline-flex h-9 shrink-0 items-center justify-center rounded-(--button-border-radius) border border-transparent bg-(--editing) px-5 text-sm leading-5 whitespace-nowrap text-(--editing-foreground) transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-[color-mix(in_srgb,var(--editing),var(--editing-foreground)_20%)] enabled:active:bg-[color-mix(in_srgb,var(--editing),var(--editing-foreground)_30%)] disabled:cursor-default disabled:opacity-40 sm:h-11.5"
					disabled={saving}
				>
					{change.slug === null ? 'Create' : 'Save'}
				</button>
			</div>
		</form>
	{/if}
</dialog>
