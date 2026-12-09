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
		if (layout.startsWith('outlined') || layout.startsWith('boxed')) {
			return `grid grid-cols-1 gap-5 [--row:1] sm:gap-7 md:grid-cols-2 ${layout.endsWith('3-columns') ? 'xl:grid-cols-3' : ''}`;
		}
		// Columns like cards-3-columns, with media in its own aspect ratio, which each item sets as
		// --media-aspect-ratio. Each card spans two rows of the grid, one for its media and one for its
		// text, so the media in a row share a bottom line and the titles below them line up, whatever
		// the descriptions' lengths. The columns are narrow enough to take media taller than the screen.
		if (layout === 'natural-3-columns') {
			return `
				grid grid-cols-1 gap-x-5 gap-y-10 [--row:1] sm:gap-x-7 md:grid-cols-2 md:gap-y-20 xl:grid-cols-3
				*:data-[type=node]:row-span-2 *:data-[type=node]:grid *:data-[type=node]:grid-rows-subgrid *:data-[type=node]:gap-y-0
				[&_.ew-card]:row-span-2 [&_.ew-card]:grid [&_.ew-card]:grid-rows-subgrid [&_.ew-card]:gap-y-0
				[&_.ew-card-media]:self-end [&_.ew-card-media]:aspect-[var(--media-aspect-ratio,4/3)]
			`;
		}
		// Items alternate between a left and a right column, with space between them.
		// - Media keeps its own aspect ratio. Items are nearly half the page wide, so each narrows to
		//   keep its media within 80svh; w-full keeps it at full width up to that.
		// - From md, each item spans five of twelve columns and two rows, and starts a row after the one
		//   before, so it begins about halfway down its neighbor, however tall either is. Only the
		//   second item needs placing; the grid follows on from it.
		// - The row gap is the least space between two items in a column.
		// - An item in the right column keeps to its outer edge.
		if (layout === 'staggered') {
			return `
				grid grid-cols-1 gap-y-10 [--row:1]
				[&_.ew-card-media]:aspect-[var(--media-aspect-ratio,4/3)]
				*:data-[type=node]:w-full *:data-[type=node]:max-w-[calc(80svh*var(--media-aspect-ratio,4/3))]

				md:grid-cols-12 md:gap-x-7 md:gap-y-24
				md:*:data-[type=node]:col-span-5 md:*:data-[type=node]:col-start-1
				md:*:data-[type=node]:row-span-2 md:*:data-[type=node]:self-start
				md:[&>:nth-child(2_of_[data-type=node])]:row-start-2

				md:[&>:nth-child(even_of_[data-type=node])]:col-start-8
				md:[&>:nth-child(even_of_[data-type=node])]:ml-auto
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
