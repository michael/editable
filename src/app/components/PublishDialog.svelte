<script lang="ts">
	import { get_publish_status, publish_site } from '#app/api.remote.js';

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
	// Only asked for while the dialog is open.
	let status = $derived(open ? get_publish_status() : null);
	let running = $derived(status?.current?.running ?? false);
	let published_at = $derived(status?.current?.published_at);
	// Whether publishing was started here, to say that it succeeded.
	let started = $state(false);
	let request_failed = $state(false);
	let failed = $derived(request_failed || (status?.current?.failed ?? false));

	const tw_button =
		'inline-flex min-h-9 items-center justify-center rounded-[max(0px,calc(min(1rem,var(--button-border-radius))-0.25rem-1px))] border-0 bg-transparent px-3 py-2 text-sm leading-5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-(--muted) enabled:active:bg-(--foreground)/10 disabled:cursor-default disabled:opacity-40';

	$effect(() => {
		if (open && dialog_ref && !dialog_ref.open) {
			dialog_ref.showModal();
			// showModal() focuses Close first; Enter should publish.
			requestAnimationFrame(() => publish_button_ref?.focus());
		} else if (!open && dialog_ref?.open) {
			dialog_ref.close();
		}
	});

	// Publishing goes on without the dialog, which finds it under way when opened again.
	$effect(() => {
		if (!running) return;
		const timer = setInterval(() => void status?.refresh().catch(() => {}), 1000);
		return () => clearInterval(timer);
	});

	function close() {
		started = false;
		request_failed = false;
		onclose();
	}

	async function publish() {
		request_failed = false;
		try {
			await publish_site();
			started = true;
		} catch (err) {
			console.error('Publishing failed:', err);
			request_failed = true;
		}
	}
</script>

<dialog
	bind:this={dialog_ref}
	class="m-0 h-screen max-h-none w-screen max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-(--foreground)/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--editing)"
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
			class="fixed top-1/2 left-1/2 flex max-h-[calc(100dvh-2.5rem)] w-[min(28rem,calc(100vw-2.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-[min(1rem,var(--button-border-radius))] border border-(--stroke) bg-(--background) p-4 text-(--foreground)"
			onsubmit={(event) => {
				event.preventDefault();
				void publish();
			}}
		>
			<h3 id="ew-publish-title" class="m-0 text-base font-medium">Publish site</h3>
			<p id="ew-publish-message" class="m-0 text-sm leading-6 text-(--muted-foreground)">
				Makes everything saved so far public at
				<a class="text-(--foreground) underline" href={origin} target="_blank" rel="noopener"
					>{new URL(origin).host}</a
				>.
			</p>
			<p class="m-0 text-sm leading-6 text-(--muted-foreground)" role="status">
				{#if running}
					Publishing… You can close this and keep working.
				{:else if failed}
					<span class="text-[color-mix(in_oklch,red_65%,var(--foreground))]">
						Publishing failed. Try again. If it keeps failing, the server’s log says why.
					</span>
				{:else if started}
					Published. Changes can take a minute to show up.
				{:else if published_at}
					Last published {new Date(published_at).toLocaleString('en', {
						dateStyle: 'medium',
						timeStyle: 'short'
					})}.
				{:else if status?.ready}
					Not published yet. The first time takes longer.
				{/if}
			</p>
			<div class="flex justify-end gap-3">
				<button type="button" class={tw_button} onclick={close}>Close</button>
				<button bind:this={publish_button_ref} type="submit" class={tw_button} disabled={running}>
					{running ? 'Publishing…' : 'Publish'}
				</button>
			</div>
		</form>
	{/if}
</dialog>
