<script lang="ts">
	let {
		onload
	}: {
		/** Shows the page as saved now. */
		onload: () => void;
	} = $props();
</script>

<div
	class="fixed top-[max(1rem,env(safe-area-inset-top,0px))] left-1/2 z-50 flex max-w-[calc(100vw-2.5rem)] -translate-x-1/2 items-center gap-3 rounded-(--button-border-radius) border border-(--stroke) bg-(--background) px-4 py-2 text-sm leading-5 text-(--foreground)"
	role="status"
>
	<span class="whitespace-nowrap">This page was updated.</span>
	<button
		type="button"
		class="cursor-pointer border-0 bg-transparent p-0 text-sm leading-5 font-medium text-(--editing) underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing)"
		onclick={onload}
	>
		Show
	</button>
</div>
