<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { afterNavigate } from '$app/navigation';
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
	let is_selection_in_bar = $derived(
		is_selection_inside && selection?.path[items_path.length + 1] !== 'body'
	);
	// Up and down move the caret to the closest label, which need not be the open tab's.
	let is_entering_bar = $state(false);

	let opened_id = $state<string>();
	// While editing, the tab that holds the selection shows, so undo leads to the right one too.
	let selected_id = $derived(
		is_selection_in_bar && is_entering_bar ? undefined : get_selected_id()
	);
	let active_id = $derived(
		[selected_id, opened_id].find((id) => id && node.items.nodes.includes(id)) ?? get_caret_id()
	);

	// Keeps the tab open once the selection leaves it.
	$effect(() => {
		if (active_id) opened_id = active_id;
	});

	// A caret that enters the bar from above or below goes to the open tab's label, so moving out of
	// a body never swaps it for another. Svedit handles the browser's own caret first.
	$effect(() => {
		if (!is_selection_in_bar || !is_entering_bar) return;
		tick().then(() => {
			const index = node.items.nodes.findIndex((id) => id === active_id);
			if (index >= 0 && selection?.path[items_path.length] !== index) {
				svedit.session.selection = {
					type: 'text',
					path: [...items_path, index, 'label'],
					anchor_offset: 0,
					focus_offset: 0
				};
			}
			is_entering_bar = false;
		});
	});

	function onkeydown(event: KeyboardEvent) {
		is_entering_bar =
			svedit.editable &&
			!is_selection_in_bar &&
			!event.shiftKey &&
			(event.key === 'ArrowUp' || event.key === 'ArrowDown');
	}

	function get_selected_id(): string | undefined {
		if (!selection || !is_selection_inside) return;
		if (selection.path.length > items_path.length) {
			return node.items.nodes[Number(selection.path[items_path.length])];
		}
		// A caret between two tabs selects neither.
		if (selection.type !== 'node' || selection.anchor_offset === selection.focus_offset) return;
		return node.items.nodes[Math.min(selection.anchor_offset, selection.focus_offset)];
	}

	/** The tab at a caret in the bar, such as where the open tab was deleted, or the first one. */
	function get_caret_id(): string | undefined {
		const is_caret =
			is_selection_inside &&
			selection?.type === 'node' &&
			selection.path.length === items_path.length;
		const offset = is_caret ? selection.anchor_offset : 0;
		return node.items.nodes[Math.min(offset, node.items.nodes.length - 1)];
	}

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
	// On load too, as afterNavigate fires too early there when a block, such as code, loads lazily.
	onMount(() => void open_hash_target());
	afterNavigate(open_hash_target);
</script>

<svelte:window
	onhashchange={open_hash_target}
	{onkeydown}
	onpointerdown={() => (is_entering_bar = false)}
/>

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
				path={[...path, 'items']}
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
				<NodeArrayProperty class="body-node-array" path={[...path, 'items', index, 'body']} />
			</div>
		{/if}
	{/each}
	<!-- Greys out everything around the tabs being edited. The mid grey shows on light and dark
	backgrounds alike. A shadow takes no clicks. -->
	{#if is_selection_inside}
		<div
			contenteditable="false"
			class="pointer-events-none absolute inset-[anchor(inside)] z-20 text-neutral-500/35 shadow-[0_0_0_100000px_currentcolor] transition-opacity duration-200 starting:opacity-0"
			style="position-anchor: --{serialize_path(path)};"
		></div>
	{/if}
</Node>
