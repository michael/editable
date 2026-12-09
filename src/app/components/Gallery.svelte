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
	let node: Nodes['gallery'] = $derived(svedit.session.get(path));
	let is_carousel = $derived(node.layout === 'carousel-1-column');
	let padding_top_generous = $derived(!section || section.is_start);
	let padding_bottom_generous = $derived(!section || section.is_end);
	let grid_layout = $derived.by(get_grid_layout);

	function get_grid_layout() {
		const layouts = {
			mixed: `
	    	[--row:1]
				grid grid-cols-6

				*:col-span-6 *:**:[.image-wrapper]:aspect-[2/1]
				[&>:nth-child(6n+2_of_[data-type=node])]:col-span-3 [&>:nth-child(6n+2_of_[data-type=node])]:**:[.image-wrapper]:aspect-square [&>:nth-child(6n+3_of_[data-type=node])]:col-span-3
				[&>:nth-child(6n+3_of_[data-type=node])]:**:[.image-wrapper]:aspect-square [&>:nth-child(6n+4_of_[data-type=node])]:col-span-2 [&>:nth-child(6n+4_of_[data-type=node])]:**:[.image-wrapper]:aspect-[4/6] [&>:nth-child(6n+5_of_[data-type=node])]:col-span-2 [&>:nth-child(6n+5_of_[data-type=node])]:**:[.image-wrapper]:aspect-[4/6] [&>:nth-child(6n+6_of_[data-type=node])]:col-span-2 [&>:nth-child(6n+6_of_[data-type=node])]:**:[.image-wrapper]:aspect-[4/6]
   		`,
			// Rows alternate a square with a wide image spanning two columns. Wide images take their
			// height from the square beside them, so both line up whatever the gap. A wide image left
			// alone in the last row keeps an aspect ratio of its own.
			alternating: `
				[--row:1]
				grid grid-cols-3
				**:[.image-wrapper]:aspect-square
				[&>:nth-child(4n+2_of_[data-type=node])]:col-span-2 [&>:nth-child(4n+2_of_[data-type=node])]:**:[.image-wrapper]:aspect-auto [&>:nth-child(4n+2_of_[data-type=node])]:**:[.image-wrapper]:h-full [&>:nth-child(4n+2_of_[data-type=node])]:**:[.image-wrapper]:[contain:size]
				[&>:nth-child(4n+3_of_[data-type=node])]:col-span-2 [&>:nth-child(4n+3_of_[data-type=node])]:**:[.image-wrapper]:aspect-auto [&>:nth-child(4n+3_of_[data-type=node])]:**:[.image-wrapper]:h-full [&>:nth-child(4n+3_of_[data-type=node])]:**:[.image-wrapper]:[contain:size]
				[&>:nth-child(4n+3_of_[data-type=node]):nth-last-child(1_of_[data-type=node])]:**:[.image-wrapper]:aspect-[2/1] [&>:nth-child(4n+3_of_[data-type=node]):nth-last-child(1_of_[data-type=node])]:**:[.image-wrapper]:[contain:none]
			`,
			portraits: `
	     	[--row:1]
				grid grid-cols-3
				**:[.image-wrapper]:aspect-[3/4]
   		`,
			'squares-2-columns': `
				[--row:1]
				grid grid-cols-1 md:grid-cols-2
				**:[.image-wrapper]:aspect-square
			`,
			'squares-3-columns': `
				[--row:1]
				grid grid-cols-2 md:grid-cols-3
				**:[.image-wrapper]:aspect-square
			`,
			squares: `
	     	[--row:1]
				grid grid-cols-2 md:grid-cols-4
				**:[.image-wrapper]:aspect-square
   		`,
			landscapes: `
	     	[--row:1]
				grid grid-cols-1 md:grid-cols-2
				**:[.image-wrapper]:aspect-[4/3]
   		`,
			'compact-landscapes': `
	     	[--row:1]
				grid grid-cols-4 lg:grid-cols-5 xl:grid-cols-6
				**:[.image-wrapper]:aspect-[2/1]
   		`
		};

		return layouts[node.layout ?? 'mixed'];
	}
</script>

<Node {path}>
	<div class="text-(--foreground)">
		<div class={is_carousel ? 'w-full' : 'mx-auto w-full max-w-7xl'}>
			<div
				class={[
					// Slides always fill their frame, whatever each image's fit, so the neighbors peek in.
					// They are square on phones and widen to 16:9 from md.
					is_carousel
						? '**:[.image-wrapper]:aspect-square md:**:[.image-wrapper]:aspect-video **:[img,video]:object-cover!'
						: 'px-5 sm:px-7',
					padding_top_generous ? 'pt-block-generous' : 'pt-block-compact',
					padding_bottom_generous ? 'pb-block-generous' : 'pb-block-compact'
				]}
			>
				{#if is_carousel}
					<GalleryCarousel path={[...path, 'gallery_items']} layout={node.layout} />
				{:else}
					<NodeArrayProperty
						class="flex flex-col gap-5 sm:gap-7 {grid_layout}"
						path={[...path, 'gallery_items']}
					/>
				{/if}
			</div>
		</div>
	</div>
</Node>
