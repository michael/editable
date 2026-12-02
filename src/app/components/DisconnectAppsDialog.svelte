<script lang="ts">
	import { disconnect_apps } from '#app/api.remote.js';

	let {
		count = 0,
		open = false,
		onclose,
		ondisconnected
	}: {
		count?: number;
		open?: boolean;
		onclose: () => void;
		ondisconnected: () => void;
	} = $props();

	let dialog_ref = $state<HTMLDialogElement>();
	let confirm_button_ref = $state<HTMLButtonElement>();
	let disconnect_error = $state('');
	let disconnecting = $state(false);

	$effect(() => {
		if (open && dialog_ref && !dialog_ref.open) {
			dialog_ref.showModal();
			// showModal() focuses Cancel first; Enter should confirm.
			requestAnimationFrame(() => confirm_button_ref?.focus());
		} else if (!open && dialog_ref?.open) {
			dialog_ref.close();
		}
	});

	// Closing clears a failure, so the dialog opens clean next time.
	function close() {
		disconnect_error = '';
		onclose();
	}

	function handle_cancel(event: Event) {
		event.preventDefault();
		close();
	}

	function handle_click(event: MouseEvent) {
		if (event.target === dialog_ref) close();
	}

	async function confirm_disconnect() {
		disconnecting = true;
		disconnect_error = '';
		try {
			await disconnect_apps();
			ondisconnected();
		} catch (err) {
			disconnect_error = err instanceof Error ? err.message : 'Failed to disconnect apps.';
		} finally {
			disconnecting = false;
		}
	}
</script>

<dialog
	bind:this={dialog_ref}
	class="m-0 h-screen max-h-none w-screen max-w-none overflow-visible border-0 bg-transparent p-0 backdrop:bg-(--foreground)/10 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-(--editing)"
	aria-labelledby="ew-disconnect-apps-title"
	aria-describedby="ew-disconnect-apps-message"
	oncancel={handle_cancel}
	onclick={handle_click}
>
	{#if open}
		<form
			class="fixed top-1/2 left-1/2 flex max-h-[calc(100dvh-2.5rem)] w-[min(28rem,calc(100vw-2.5rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-[min(1rem,var(--button-border-radius))] border border-(--stroke) bg-(--background) p-4 text-(--foreground)"
			onsubmit={(event) => {
				event.preventDefault();
				void confirm_disconnect();
			}}
		>
			<h3 id="ew-disconnect-apps-title" class="m-0 text-base font-medium">Disconnect apps</h3>
			<p id="ew-disconnect-apps-message" class="m-0 text-sm leading-6 text-(--muted-foreground)">
				AI apps such as Claude or ChatGPT can edit this site once you connect them.
				{count === 1 ? 'One is' : `${count} are`} connected now. Disconnecting ends their access right
				away, and each needs your approval to connect again.
			</p>
			{#if disconnect_error}
				<p class="m-0 text-sm text-[color-mix(in_oklch,red_65%,var(--foreground))]" role="alert">
					{disconnect_error}
				</p>
			{/if}
			<div class="flex justify-end gap-3">
				<button
					type="button"
					class="inline-flex min-h-9 items-center justify-center rounded-[max(0px,calc(min(1rem,var(--button-border-radius))-0.25rem-1px))] border-0 bg-transparent px-3 py-2 text-sm leading-5 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-(--muted) enabled:active:bg-(--foreground)/10 disabled:cursor-default disabled:opacity-40"
					onclick={close}
					disabled={disconnecting}
				>
					Cancel
				</button>
				<button
					bind:this={confirm_button_ref}
					type="submit"
					class="inline-flex min-h-9 items-center justify-center rounded-[max(0px,calc(min(1rem,var(--button-border-radius))-0.25rem-1px))] border-0 bg-transparent px-3 py-2 text-sm leading-5 font-medium text-[color-mix(in_oklch,red_65%,var(--foreground))] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing) enabled:cursor-pointer enabled:hover:bg-(--muted) enabled:active:bg-(--foreground)/10 disabled:cursor-default disabled:opacity-40"
					disabled={disconnecting}
				>
					{disconnecting ? 'Disconnecting…' : 'Disconnect'}
				</button>
			</div>
		</form>
	{/if}
</dialog>
