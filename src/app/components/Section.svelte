<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { Nodes } from '#app/document_schema.js';
	import type { DocumentPath } from 'svedit';
	import { get_svedit_context } from '#app/svedit_context.js';

	const svedit = get_svedit_context();
	let { path, children }: { path: DocumentPath; children?: Snippet } = $props();
	let node: Nodes['section'] = $derived(svedit.session.get(path));
</script>

<!-- The color set reassigns every color token, so blocks inside follow it without changes of their own.
Color set 1 is the page's own, so only the others paint their background. While editing, the node
gaps at the section's start and end mark its boundaries with the bracket ends styled below. -->
<section
	class={[
		`ew-${node.colorset} text-(--foreground)`,
		node.colorset !== 'colorset-1' && 'bg-(--background)'
	]}
>
	{#if children}
		{@render children()}
	{/if}
</section>

<style>
	/* Gaps at the start or end of a section add bracket ends to their line, which bend into the section:
	down where a section starts, up where one ends, both between two sections. The ends are 1px wide
	dashed gradients at the line's inset, three 3px dashes long, starting with a dash next to the line.
	Svedit sizes a gap marker between touching blocks to the minimum gap size, so these markers get 2rem
	to fit the ends. They stay while the caret shows in the gap (see node_gap_class in
	document_config.ts). The line is 1px thick around the middle of the gap, so the ends start half a
	pixel away from it: the stroke color is translucent and would darken where they overlap. */
	:global(.ew-section-start),
	:global(.ew-section-end) {
		--node-caret-gap-min-size: 2rem;
		--ew-tick-color: var(--node-caret-gap-color, var(--editing-stroke));
		--ew-tick-down: repeating-linear-gradient(var(--ew-tick-color) 0 3px, #0000 3px 6px);
		--ew-tick-up: repeating-linear-gradient(to top, var(--ew-tick-color) 0 3px, #0000 3px 6px);
		--ew-below: calc(50% + 8px) / 1px 15px no-repeat;
		--ew-above: calc(50% - 8px) / 1px 15px no-repeat;
	}

	:global(.ew-section-start) {
		background:
			var(--ew-tick-down) left var(--node-caret-marker-inset) top var(--ew-below),
			var(--ew-tick-down) right var(--node-caret-marker-inset) top var(--ew-below);
	}

	:global(.ew-section-end) {
		background:
			var(--ew-tick-up) left var(--node-caret-marker-inset) top var(--ew-above),
			var(--ew-tick-up) right var(--node-caret-marker-inset) top var(--ew-above);
	}

	:global(.ew-section-start.ew-section-end) {
		background:
			var(--ew-tick-down) left var(--node-caret-marker-inset) top var(--ew-below),
			var(--ew-tick-down) right var(--node-caret-marker-inset) top var(--ew-below),
			var(--ew-tick-up) left var(--node-caret-marker-inset) top var(--ew-above),
			var(--ew-tick-up) right var(--node-caret-marker-inset) top var(--ew-above);
	}
</style>
