<script lang="ts">
	import type { DocumentPath } from 'svedit';
	import type { Nodes } from '#app/document_schema.js';
	import { get_svedit_context } from '#app/svedit_context.js';
	import { get_tabs } from '#app/tabs_context.js';
	import { Node, TextProperty } from 'svedit';

	const svedit = get_svedit_context();
	const tabs = get_tabs();
	let { path }: { path: DocumentPath } = $props();
	let node: Nodes['tab'] = $derived(svedit.session.get(path));
	let is_active = $derived(tabs.active_id === node.id);
	let button_attributes = $derived(
		svedit.editable
			? {}
			: {
					type: 'button',
					role: 'tab',
					'aria-selected': is_active,
					'aria-controls': `${node.id}-panel`,
					tabindex: is_active ? 0 : -1,
					onclick: () => tabs.open(node.id),
					onkeydown
				}
	);

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
		event.preventDefault();
		tabs.step(event.key === 'ArrowRight' ? 1 : -1);
	}
</script>

<!-- The label only; Tabs renders the body below the bar. A pill interior: the button radius minus the
shell's padding and border. The open tab takes the primary fill; the others darken the shell's muted
fill on hover. -->
<Node class="flex" {path}>
	<svelte:element
		this={svedit.editable ? 'div' : 'button'}
		{...button_attributes}
		class={[
			'ew-tab inline-flex min-h-9 max-w-full min-w-9 items-center justify-center rounded-[max(0px,calc(var(--button-border-radius)-0.25rem-1px))] px-4 py-1.5 text-center text-sm leading-5 font-normal wrap-anywhere focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--editing)',
			is_active
				? 'ew-native-selection bg-(--foreground) text-(--background)'
				: 'cursor-pointer text-(--foreground) transition-colors hover:bg-[color-mix(in_srgb,var(--muted),var(--foreground)_5%)] active:bg-[color-mix(in_srgb,var(--muted),var(--foreground)_10%)]'
		]}
	>
		<TextProperty tag="span" path={[...path, 'label']} placeholder="Tab" />
	</svelte:element>
</Node>
