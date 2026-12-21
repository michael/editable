<script lang="ts">
	import { serialize_path, type DocumentPath } from 'svedit';
	import { update_media } from '#app/media.js';
	import { get_svedit_context } from '#app/svedit_context.js';

	const svedit = get_svedit_context();

	let { path }: { path: DocumentPath } = $props();
	let node = $derived(svedit.session.get(path));

	function update(show_controls: boolean) {
		const tr = svedit.session.tr;
		update_media(tr, path, { show_controls });
		svedit.session.apply(tr);
		// The checkbox takes focus from Svedit; hand it back once its event is done.
		setTimeout(() => svedit.focus_canvas(), 0);
	}
</script>

<div
	class="pointer-events-auto absolute z-30 mb-3 inline-flex max-w-[calc(100vw-2.5rem)] rounded-(--button-border-radius) border border-(--stroke) bg-(--background) p-1 text-(--foreground)"
	style="position-anchor: --{serialize_path(
		path
	)}; position-area: block-start span-all; justify-self: anchor-center;"
>
	<label
		class="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-[max(0px,calc(var(--button-border-radius)-0.25rem-1px))] px-3 text-sm leading-5 font-medium transition-colors hover:bg-(--muted) active:bg-(--foreground)/10"
	>
		<input
			type="checkbox"
			checked={node.show_controls}
			onchange={(event) => update(event.currentTarget.checked)}
			class="size-4 shrink-0 cursor-pointer rounded-[min(0.25rem,var(--button-border-radius))] border-(--stroke)! bg-(--muted)! text-(--editing) ring-0 checked:border-transparent! checked:bg-(--editing)! focus:ring-0 focus:ring-offset-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing)"
		/>
		Show video controls
	</label>
</div>
