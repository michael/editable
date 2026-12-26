<script lang="ts">
	import type { Snippet } from 'svelte';
	import { reveal } from '#app/reveal.js';

	let {
		media,
		title,
		description,
		href = '',
		target = '_self',
		editable = false,
		outlined = false,
		boxed = false
	}: {
		media: Snippet;
		title: Snippet;
		description?: Snippet;
		href?: string;
		target?: string;
		editable?: boolean;
		outlined?: boolean;
		boxed?: boolean;
	} = $props();
	let render_as_link = $derived(!editable && !!href);
</script>

<!-- An outlined card frames its media and text, with the media running edge to edge above a
divider. A boxed card fills with the muted color instead of drawing lines. Both fill their grid cell,
so frames in a row share one height. -->
<svelte:element
	this={render_as_link ? 'a' : 'div'}
	href={render_as_link ? href : undefined}
	target={render_as_link && target !== '_self' ? target : undefined}
	class={[
		'ew-card group/card block min-w-0 outline-2 outline-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing)',
		(outlined || boxed) && 'h-full overflow-hidden rounded-(--image-border-radius)',
		outlined && 'border border-(--stroke) bg-(--background)',
		boxed && 'ew-muted-surface'
	]}
	{@attach reveal()}
>
	<div
		class={[
			'ew-card-media aspect-4/3 overflow-hidden',
			outlined ? 'border-b border-(--stroke)' : !boxed && 'rounded-(--image-border-radius)'
		]}
	>
		{@render media()}
	</div>
	<div class={outlined || boxed ? 'p-6 sm:p-8' : 'pt-5 sm:pt-6'}>
		<div
			class={[
				'display-5',
				href &&
					'underline decoration-[color-mix(in_oklab,currentColor_30%,transparent)] decoration-[0.0625em] underline-offset-[0.15em] transition-colors',
				render_as_link && 'group-hover/card:decoration-current group-active/card:decoration-current'
			]}
		>
			{@render title()}
		</div>
		{#if description}
			<div class="pt-2 body-base text-(--muted-foreground)">
				{@render description()}
			</div>
		{/if}
	</div>
</svelte:element>
