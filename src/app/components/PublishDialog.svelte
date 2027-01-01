<script lang="ts">
	import {
		get_publish_changes,
		get_publish_status,
		publish_site,
		stop_publish
	} from '#app/api.remote.js';
	import { site } from '#app/client_site.js';
	import { resolve_href } from '#app/document_links.js';
	import type { ContentChange } from '#app/server_publish.js';

	let {
		origin,
		open = false,
		onclose
	}: {
		/** The public site's URL. */
		origin: string;
		open?: boolean;
		onclose: () => void;
	} = $props();

	let dialog_ref = $state<HTMLDialogElement>();
	let publish_button_ref = $state<HTMLButtonElement>();
	// The toolbar shows it too.
	const status = get_publish_status();
	let running = $derived(status.current?.running ?? false);
	let progress = $derived(status.current?.progress);
	let published_at = $derived(status.current?.published_at);
	// Only asked for while the dialog is open, and again once publishing is done.
	let changes_query = $derived(open && !running ? get_publish_changes() : null);
	let changes = $derived(changes_query?.loading ? null : changes_query?.current);
	// Known before the list is, which keeps the dialog from jumping when it arrives.
	let change_count = $derived(changes?.length ?? status.current?.change_count);
	// Whether publishing was started here, to say that it succeeded.
	let started = $state(false);
	let request_failed = $state(false);
	let everything = $state(false);
	let failed = $derived(request_failed || (status.current?.failed ?? false));

	let stopped = $derived(status.current?.stopped ?? false);
	let succeeded = $derived(started && !running && !failed && !stopped);
	let host = $derived(new URL(origin).host);
	let published_label = $derived(
		published_at &&
			new Date(published_at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' })
	);

	const progress_labels = {
		building: 'Building page',
		uploading: 'Uploading file',
		removing: 'Removing old file'
	};

	const tw_secondary_button =
		'inline-flex h-9 shrink-0 items-center justify-center rounded-(--button-border-radius) border border-(--stroke) bg-(--background) px-5 text-sm leading-5 whitespace-nowrap text-(--foreground) transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-(--muted) enabled:active:bg-(--foreground)/10 disabled:cursor-default disabled:opacity-40 sm:h-11.5';
	const tw_primary_button =
		'inline-flex h-9 shrink-0 items-center justify-center rounded-(--button-border-radius) border border-transparent bg-(--editing) px-5 text-sm leading-5 whitespace-nowrap text-(--editing-foreground) transition-colors not-disabled:cursor-pointer not-disabled:hover:bg-[color-mix(in_srgb,var(--editing),var(--editing-foreground)_20%)] not-disabled:active:bg-[color-mix(in_srgb,var(--editing),var(--editing-foreground)_30%)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) disabled:cursor-default disabled:opacity-40 sm:h-11.5';

	$effect(() => {
		if (open && dialog_ref && !dialog_ref.open) {
			dialog_ref.showModal();
			void status.refresh();
			// showModal() focuses Close first; Enter should publish.
			requestAnimationFrame(() => publish_button_ref?.focus());
		} else if (!open && dialog_ref?.open) {
			dialog_ref.close();
		}
	});

	// A query keeps its last result, which publishing made outdated.
	$effect(() => void changes_query?.refresh());

	// Publishing goes on while the dialog is closed.
	$effect(() => {
		if (!running) return;
		const timer = setInterval(() => void status.refresh(), 1000);
		return () => clearInterval(timer);
	});

	function close() {
		started = false;
		request_failed = false;
		everything = false;
		onclose();
	}

	async function publish() {
		request_failed = false;
		try {
			await publish_site({ everything });
			started = true;
			everything = false;
		} catch (err) {
			console.error('Publishing failed:', err);
			request_failed = true;
		}
	}
</script>

{#snippet change_row({ title, path, type }: ContentChange)}
	<span class="flex min-w-0 items-baseline gap-2">
		<span class="truncate">{title}</span>
		{#if path}
			<span class="truncate font-mono text-xs text-(--muted-foreground)">{path}</span>
		{/if}
	</span>
	{#if type !== 'edited' || !path}
		<span class="shrink-0 text-(--muted-foreground)">
			{type === 'new' ? 'New' : type === 'deleted' ? 'Deleted' : 'On every page'}
		</span>
	{/if}
{/snippet}

<dialog
	bind:this={dialog_ref}
	class="m-0 h-screen max-h-none w-screen max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-(--foreground)/10 focus-visible:outline-none"
	aria-labelledby="ew-publish-title"
	aria-describedby="ew-publish-message"
	oncancel={(event) => {
		event.preventDefault();
		close();
	}}
	onclick={(event) => {
		if (event.target === dialog_ref) close();
	}}
>
	{#if open}
		<form
			class="fixed top-1/2 left-1/2 flex max-h-[calc(100dvh-2.5rem)] w-[min(32rem,calc(100vw-2.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-6 overflow-y-auto rounded-[min(1.5rem,var(--button-border-radius))] border border-(--stroke) bg-(--background) p-6 text-(--foreground) sm:p-8"
			onsubmit={(event) => {
				event.preventDefault();
				void publish();
			}}
		>
			<div class="flex flex-col gap-2">
				<h2 id="ew-publish-title" class="m-0 display-5">
					{succeeded ? 'Your site is live' : 'Publish your changes'}
				</h2>
				<p
					id="ew-publish-message"
					class="m-0 text-sm leading-6 text-(--muted-foreground)"
					role="status"
				>
					{#if running && stopped}
						Stopping…
					{:else if running}
						Publishing… You can close this. Editing is paused until it is done.
					{:else if failed}
						<span class="text-[color-mix(in_oklch,red_65%,var(--foreground))]">
							Publishing failed. Try again. If it keeps failing, the server’s log says why.
						</span>
					{:else if stopped}
						Publishing was stopped, so some changes may be live and others not. Publish again to
						finish.
					{:else if succeeded}
						Changes can take a minute to show up.
					{:else}
						Everything saved so far goes live at
						<a
							class="rounded-sm text-(--foreground) underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing)"
							href={origin}
							target="_blank"
							rel="noopener"
						>
							{host}
						</a>.
					{/if}
				</p>
			</div>

			{#if running}
				<div class="flex flex-col gap-2 text-sm leading-6">
					<label for="ew-publish-progress" class="tabular-nums">
						{#if progress}
							{progress_labels[progress.phase]}
							{progress.done.toLocaleString('en')} of {progress.total.toLocaleString('en')}
						{:else}
							Starting…
						{/if}
					</label>
					<progress
						id="ew-publish-progress"
						class="h-2 w-full appearance-none overflow-hidden rounded-full border-0 bg-(--editing-muted) [&::-moz-progress-bar]:rounded-full [&::-moz-progress-bar]:bg-(--editing) [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-(--editing)"
						value={progress?.done ?? 0}
						max={progress?.total ?? 1}
					></progress>
				</div>
			{/if}

			{#if !running && !succeeded}
				<div class="flex flex-col gap-2 text-sm leading-6">
					<h3 id="ew-publish-changes" class="m-0 text-sm leading-6 font-medium">
						{#if change_count}
							{change_count} {change_count === 1 ? 'change' : 'changes'} since {published_label}
						{:else if change_count === 0}
							No content changes since {published_label}
						{:else if published_label}
							Last published {published_label}
						{:else if status.ready}
							Not published yet. The first time takes longer.
						{/if}
					</h3>
					{#if change_count}
						<ul
							class="m-0 max-h-60 list-none divide-y divide-(--stroke) overflow-y-auto rounded-[min(0.75rem,var(--button-border-radius))] border border-(--stroke) p-0"
							aria-labelledby="ew-publish-changes"
						>
							{#if !changes}
								<!-- As many rows as are visible without scrolling -->
								{#each { length: Math.min(change_count, 6) }, index (index)}
									<li class="flex h-10 items-center px-4">
										<span class="h-2 w-40 animate-pulse rounded-full bg-(--foreground)/10"></span>
									</li>
								{/each}
							{/if}
							{#each changes ?? [] as change, index (index)}
								<li>
									{#if change.type === 'deleted'}
										<div class="flex items-center justify-between gap-4 px-4 py-2">
											{@render change_row(change)}
										</div>
									{:else}
										<!-- A new tab, so the list stays open for checking the next one. -->
										<a
											class="flex items-center justify-between gap-4 px-4 py-2 text-(--foreground) no-underline transition-colors hover:bg-(--muted) focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--editing)"
											href={resolve_href(change.path || '/', site)}
											target="_blank"
										>
											{@render change_row(change)}
										</a>
									{/if}
								</li>
							{/each}
						</ul>
						<label class="flex min-h-9 cursor-pointer items-center gap-2 self-start">
							<input
								type="checkbox"
								bind:checked={everything}
								class="size-4 shrink-0 cursor-pointer rounded-[min(0.25rem,var(--button-border-radius))] border-(--stroke)! bg-(--muted)! text-(--editing) ring-0 checked:border-transparent! checked:bg-(--editing)! focus:ring-0 focus:ring-offset-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing)"
							/>
							Rebuild every page, which takes longer
						</label>
					{/if}
				</div>
			{/if}

			<div class="flex flex-wrap justify-end gap-3">
				<button type="button" class={tw_secondary_button} onclick={close}>Close</button>
				{#if succeeded}
					<a class="{tw_primary_button} no-underline" href={origin} target="_blank" rel="noopener">
						View live site
					</a>
				{:else if running}
					<button
						type="button"
						class={tw_secondary_button}
						disabled={stopped}
						onclick={() => stop_publish()}
					>
						Stop publishing
					</button>
				{:else}
					<button bind:this={publish_button_ref} type="submit" class={tw_primary_button}>
						Publish
					</button>
				{/if}
			</div>
		</form>
	{/if}
</dialog>
