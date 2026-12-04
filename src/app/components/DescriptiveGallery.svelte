<script lang="ts">
	import type { Nodes } from '#app/document_schema.js';
	import { get_svedit_context } from '#app/svedit_context.js';
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath, NodeArrayAttachmentContext } from 'svedit';
	import GalleryCarousel from './GalleryCarousel.svelte';

	let {
		path,
		mark: section = null
	}: { path: DocumentPath; mark?: NodeArrayAttachmentContext | null } = $props();
	const svedit = get_svedit_context();
	let node: Nodes['descriptive_gallery'] = $derived(svedit.session.get(path));
	let layout = $derived(node.layout || 'cards-3-columns');
	let is_carousel = $derived(layout.startsWith('carousel'));
	let padding_top_generous = $derived(!section || section.is_start);
	let padding_bottom_generous = $derived(!section || section.is_end);
	let grid_class = $derived.by(get_grid_class);

	function get_grid_class() {
		if (layout === 'compact') {
			return 'grid grid-cols-1 gap-x-10 gap-y-8 [--row:1] md:grid-cols-2 md:gap-y-7 lg:gap-x-14';
		}
		if (layout.startsWith('outlined')) {
			return `grid grid-cols-1 gap-5 [--row:1] sm:gap-7 md:grid-cols-2 ${layout === 'outlined-3-columns' ? 'xl:grid-cols-3' : ''}`;
		}
		// Items alternate between a left and a right column with space between them. Each spans two
		// rows and starts a row after the one before, so it begins about halfway down its neighbor,
		// however tall either is. Only the second item needs placing; the grid follows on from it. A
		// card narrower than its column keeps to the column's outer edge.
		if (layout === 'staggered') {
			return `
				grid grid-cols-1 gap-y-10 [--row:1]
				md:grid-cols-12 md:gap-x-7 md:gap-y-16
				md:[&>[data-type=node]]:col-span-5 md:[&>[data-type=node]]:col-start-1
				md:[&>[data-type=node]]:row-span-2 md:[&>[data-type=node]]:self-start
				md:[&>:nth-child(even_of_[data-type=node])]:col-start-8
				md:[&>:nth-child(even_of_[data-type=node])_.ew-card]:ml-auto
				md:[&>:nth-child(2_of_[data-type=node])]:row-start-2
			`;
		}
		return `grid grid-cols-1 gap-x-5 gap-y-10 [--row:1] sm:gap-x-7 md:grid-cols-2 md:gap-y-20 ${layout === 'cards-3-columns' ? 'xl:grid-cols-3' : ''}`;
	}
</script>

<Node class="ew-descriptive-gallery" {path}>
	<div class={is_carousel ? 'w-full' : 'mx-auto w-full max-w-7xl'}>
		<div
			class={[
				!is_carousel && 'px-5 sm:px-7',
				padding_top_generous ? 'pt-block-generous' : 'pt-block-compact',
				padding_bottom_generous ? 'pb-block-generous' : 'pb-block-compact'
			]}
		>
			{#if is_carousel}
				<GalleryCarousel path={[...path, 'items']} {layout} />
			{:else}
				<NodeArrayProperty class={grid_class} path={[...path, 'items']} />
			{/if}
		</div>
	</div>
</Node>
