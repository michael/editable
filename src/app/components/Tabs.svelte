<script lang="ts">
	import { onMount, tick } from 'svelte';
	import type { Nodes } from '#app/document_schema.js';
	import { get_svedit_context } from '#app/svedit_context.js';
	import { set_tabs } from '#app/tabs_context.js';
	import { Node, NodeArrayProperty, paths_equal, serialize_path } from 'svedit';
	import type { DocumentPath, NodeArrayAttachmentContext } from 'svedit';

	const svedit = get_svedit_context();
	let {
		path,
		mark: section = null
	}: { path: DocumentPath; mark?: NodeArrayAttachmentContext | null } = $props();
	let node: Nodes['tabs'] = $derived(svedit.session.get(path));
	let padding_top_generous = $derived(!section || section.is_start);

	let items_path = $derived([...path, 'items']);
	let selection = $derived(svedit.editable ? svedit.session.selection : null);
	let is_selection_inside = $derived(
		!!selection && paths_equal(selection.path.slice(0, items_path.length), items_path)
	);

	let opened_id = $state<string>();
	// While editing, the tab that holds the selection shows, so undo leads to the right one too.
	let active_id = $derived.by(() => {
		const ids = node.items.nodes;
		if (selection && is_selection_inside && selection.path.length > items_path.length) {
			return ids[Number(selection.path[items_path.length])];
		}
		const range = is_selection_inside && selection?.type === 'node' ? selection : null;
		const is_caret = range?.anchor_offset === range?.focus_offset;
		// A caret between two tabs selects neither, so the open one stays, unless it was deleted.
		if (is_caret && opened_id && ids.includes(opened_id)) return opened_id;
		return ids[range ? Math.min(range.anchor_offset, range.focus_offset, ids.length - 1) : 0];
	});

	// Keeps the tab open once the selection leaves it.
	$effect(() => {
		if (active_id) opened_id = active_id;
	});

	set_tabs({
		get active_id() {
			return active_id;
		},
		open: (id) => (opened_id = id),
		step(by) {
			const ids = node.items.nodes;
			const id = ids[(ids.indexOf(active_id) + by + ids.length) % ids.length];
			opened_id = id;
			document.getElementById(id)?.querySelector<HTMLElement>('[role="tab"]')?.focus();
		}
	});

	// A link to a tab, or to anything inside one, opens it.
	async function open_hash_target() {
		const id = decodeURIComponent(window.location.hash.slice(1));
		const target = id ? document.getElementById(id) : null;
		if (svedit.editable || !target) return;
		const tab_id = node.items.nodes.find(
			(tab_id) => tab_id === id || document.getElementById(`${tab_id}-panel`)?.contains(target)
		);
		if (!tab_id || tab_id === active_id) return;
		opened_id = tab_id;
		await tick();
		target.scrollIntoView({ behavior: 'instant' });
	}
	onMount(() => void open_hash_target());
</script>

<svelte:window onhashchange={open_hash_target} />

<Node class="ew-tabs" {path}>
	<div class="mx-auto w-full max-w-7xl">
		<div
			class={[
				'px-5 text-(--foreground) sm:px-7',
				padding_top_generous ? 'pt-block-generous' : 'pt-block-compact'
			]}
		>
			<!-- A pill shell around the tabs, so its edge lines up with the content. -->
			<NodeArrayProperty
				class="flex w-fit max-w-full flex-wrap gap-1 rounded-(--button-border-radius) border border-(--stroke) bg-(--muted) p-1 [--row:1]"
				path={items_path}
				role={svedit.editable ? undefined : 'tablist'}
			/>
		</div>
	</div>
	<!-- The bodies follow the bar, outside their tabs' own nodes. Editing renders only the open one.
	Visitors get all of them, so search engines and the browser's find in page reach the closed ones.
	The padding keeps a body's outer gaps apart from the gaps around the tabs, which the boundary
	enforces. Closed bodies have none, since until-found hides only their content. Blocks always
	use the compact spacing here, to keep tabs short. A closed body's videos stop. -->
	{#each node.items.nodes as tab_id, index (tab_id)}
		{#if !svedit.editable || tab_id === active_id}
			<div
				id="{tab_id}-panel"
				class={[
					tab_id === active_id && 'py-8',
					'[&_.pb-block-generous]:pb-block-compact [&_.pt-block-generous]:pt-block-compact'
				]}
				style="anchor-name: --{tab_id}-panel; --node-caret-boundary: --{tab_id}-panel;"
				role={svedit.editable ? undefined : 'tabpanel'}
				aria-labelledby={svedit.editable ? undefined : tab_id}
				hidden={tab_id === active_id ? undefined : 'until-found'}
				onbeforematch={() => (opened_id = tab_id)}
				{@attach (panel) => {
					if (tab_id !== active_id) panel.querySelectorAll('video').forEach((v) => v.pause());
				}}
			>
				<NodeArrayProperty class="body-node-array" path={[...items_path, index, 'body']} />
			</div>
		{/if}
	{/each}
	<!-- Greys out everything around the tabs being edited. The mid grey shows on light and dark
	backgrounds alike. A shadow takes no clicks. -->
	{#if is_selection_inside}
		<div
			contenteditable="false"
			class="pointer-events-none absolute inset-[anchor(inside)] z-20 text-neutral-500/60 shadow-[0_0_0_100000px_currentcolor] transition-opacity duration-200 starting:opacity-0"
			style="position-anchor: --{serialize_path(path)};"
		></div>
	{/if}
</Node>
