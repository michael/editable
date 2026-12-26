<script lang="ts">
	import { get_app_context } from '#app/app_context.js';
	import { get_svedit_context } from '#app/svedit_context.js';
	import { get_block_link_dialog } from '#app/block_link_dialog_context.svelte.js';
	import {
		anchor_name_error,
		rename_block,
		suggest_anchor_name
	} from '#app/block_anchor.svelte.js';
	import { is_anchor_name } from '#app/anchor_renames.js';

	const app = get_app_context();
	const svedit = get_svedit_context();
	const block_link_dialog = get_block_link_dialog();

	let dialog_ref = $state<HTMLDialogElement>();
	let input_ref = $state<HTMLInputElement>();
	let submit_ref = $state<HTMLButtonElement>();
	let target = $derived(block_link_dialog.state.target);
	let id = $derived(target ? (svedit.session.get([...target.path, target.index])?.id ?? '') : '');
	// Starts as the block's name, or a suggested one for a generated id, each time a block is opened,
	// and is then edited.
	let name = $derived(
		!target
			? ''
			: is_anchor_name(id) || !target.can_rename
				? id
				: suggest_anchor_name(svedit.session, id)
	);
	let renaming = $derived(name !== id);
	let error = $derived(renaming ? anchor_name_error(svedit.session, id, name) : '');
	// Names are shared by all languages and given in the main one, as the language switcher names it.
	let main_language_name = $derived(
		new Intl.DisplayNames([app.languages[0]], { type: 'language', languageDisplay: 'standard' }).of(
			app.languages[0]
		) ?? app.languages[0]
	);

	$effect(() => {
		if (target && dialog_ref && !dialog_ref.open) {
			dialog_ref.showModal();
			// Without a name to edit, Enter copies the link.
			if (input_ref) input_ref.select();
			else submit_ref?.focus();
		} else if (!target && dialog_ref?.open) {
			dialog_ref.close();
		}
	});

	function close() {
		block_link_dialog.close();
	}

	async function copy() {
		const current = target;
		if (!current || error) return;
		const new_name = name;
		const rename = renaming ? { from: id, to: new_name } : null;
		// Copy before renaming, so a copy that fails leaves the block as it was.
		await navigator.clipboard.writeText(`${location.origin}${location.pathname}#${new_name}`);
		if (rename) rename_block(svedit.session, current.path, current.index, rename);
		close();
		current.on_copied?.(new_name, rename);
	}
</script>

<dialog
	bind:this={dialog_ref}
	class="m-0 h-screen max-h-none w-screen max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-(--foreground)/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--editing)"
	oncancel={(event) => {
		event.preventDefault();
		close();
	}}
	onclick={(event) => {
		if (event.target === dialog_ref) close();
	}}
>
	{#if target}
		<form
			class="fixed top-1/2 left-1/2 flex max-h-[calc(100dvh-2.5rem)] w-[min(28rem,calc(100vw-2.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-[min(1rem,var(--button-border-radius))] border border-(--stroke) bg-(--background) p-4 text-(--foreground)"
			onsubmit={(event) => {
				event.preventDefault();
				void copy();
			}}
		>
			<h3 class="m-0 text-base font-medium">Copy link to block</h3>
			{#if target.can_rename}
				<div class="flex flex-wrap items-center gap-2">
					<span class="text-sm wrap-anywhere text-(--muted-foreground)"
						>{location.host}{location.pathname}#</span
					>
					<input
						bind:this={input_ref}
						type="text"
						bind:value={name}
						class="min-h-9 min-w-40 flex-1 rounded-[min(0.75rem,var(--button-border-radius))] border border-(--stroke) bg-(--background) px-3 py-1 text-base leading-6 text-(--foreground) outline-none focus:border-(--editing) focus:ring-0"
						aria-label="Block name"
						aria-invalid={!!error}
						spellcheck="false"
						autocomplete="off"
						onkeydown={(event) => {
							// Keys typed here are not for the editor, which would act on the selected block.
							event.stopPropagation();
						}}
					/>
				</div>
			{:else}
				<p class="m-0 text-sm wrap-anywhere">
					<span class="text-(--muted-foreground)">{location.host}{location.pathname}#</span>{id}
				</p>
			{/if}
			{#if error}
				<p class="m-0 text-sm text-[color-mix(in_oklch,red_65%,var(--foreground))]" role="alert">
					{error}
				</p>
			{:else if renaming && is_anchor_name(id)}
				<p class="m-0 text-sm text-(--muted-foreground)">
					Links to #{id} on this site are updated. Links to it from elsewhere will stop working.
				</p>
			{:else if !target.can_rename && !is_anchor_name(id)}
				<p class="m-0 text-sm text-(--muted-foreground)">
					This block has no name yet. Switch to {main_language_name} to set one.
				</p>
			{/if}
			<div class="flex justify-end gap-3">
				<button
					type="button"
					class="inline-flex min-h-9 items-center justify-center rounded-[max(0px,calc(min(1rem,var(--button-border-radius))-0.25rem-1px))] border-0 bg-transparent px-3 py-2 text-sm leading-5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-(--muted) enabled:active:bg-(--foreground)/10 disabled:cursor-default disabled:opacity-40"
					onclick={close}
				>
					Cancel
				</button>
				<button
					bind:this={submit_ref}
					type="submit"
					class="inline-flex h-9 shrink-0 items-center justify-center rounded-(--button-border-radius) border border-transparent bg-(--editing) px-5 text-sm leading-5 whitespace-nowrap text-(--editing-foreground) transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-[color-mix(in_srgb,var(--editing),var(--editing-foreground)_20%)] enabled:active:bg-[color-mix(in_srgb,var(--editing),var(--editing-foreground)_30%)] disabled:cursor-default disabled:opacity-40"
					disabled={!!error}
				>
					{renaming ? 'Save and copy link' : 'Copy link'}
				</button>
			</div>
		</form>
	{/if}
</dialog>
