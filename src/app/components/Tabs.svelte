<script lang="ts">
	import { tick } from 'svelte';
	import { afterNavigate, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import type { Nodes } from '#app/document_schema.js';
	import { get_svedit_context } from '#app/svedit_context.js';
	import { set_tabs } from '#app/tabs_context.js';
	import { Node, NodeArrayProperty, paths_equal } from 'svedit';
	import type { DocumentPath, NodeArrayAttachmentContext } from 'svedit';

	const svedit = get_svedit_context();
	let {
		path,
		mark: section = null
	}: { path: DocumentPath; mark?: NodeArrayAttachmentContext | null } = $props();
	let node: Nodes['tabs'] = $derived(svedit.session.get(path));
	let padding_top_generous = $derived(!section || section.is_start);

	let opened_id = $state<string>();
	// While editing, the tab that holds the selection shows, so undo leads to the right one too.
	let selected_id = $derived(svedit.editable ? get_selected_id() : undefined);
	let active_id = $derived(
		[selected_id, opened_id].find((id) => id && node.items.nodes.includes(id)) ??
			node.items.nodes[0]
	);

	// Keeps the tab open once the selection leaves it.
	$effect(() => {
		if (selected_id) opened_id = selected_id;
	});

	function get_selected_id(): string | undefined {
		const selection = svedit.session.selection;
		const items_path = [...path, 'items'];
		if (!selection || !paths_equal(selection.path.slice(0, items_path.length), items_path)) return;
		if (selection.path.length > items_path.length) {
			return node.items.nodes[Number(selection.path[items_path.length])];
		}
		// A caret between two tabs selects neither.
		if (selection.type !== 'node' || selection.anchor_offset === selection.focus_offset) return;
		return node.items.nodes[Math.min(selection.anchor_offset, selection.focus_offset)];
	}

	function open(id: string) {
		opened_id = id;
		replaceState(`#${id}`, page.state);
	}

	set_tabs({
		get active_id() {
			return active_id;
		},
		open,
		step(by) {
			const ids = node.items.nodes;
			const id = ids[(ids.indexOf(active_id) + by + ids.length) % ids.length];
			open(id);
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
	afterNavigate(open_hash_target);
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
				path={[...path, 'items']}
				role={svedit.editable ? undefined : 'tablist'}
			/>
		</div>
	</div>
	<!-- The bodies follow the bar, outside their tabs' own nodes. Editing renders only the open one.
	Visitors get all of them, so search engines and the browser's find in page reach the closed ones.
	The padding keeps a body's outer gaps apart from the gaps around the tabs, which the boundary
	enforces. Closed bodies have none, since until-found hides only their content. The first and last
	block pad less than on a page. -->
	{#each node.items.nodes as tab_id, index (tab_id)}
		{#if !svedit.editable || tab_id === active_id}
			<div
				id="{tab_id}-panel"
				class={[
					tab_id === active_id && 'py-8',
					'[&_.first_.pt-block-generous]:pt-block-compact [&_.last_.pb-block-generous]:pb-block-compact'
				]}
				style="anchor-name: --{tab_id}-panel; --node-caret-boundary: --{tab_id}-panel;"
				role={svedit.editable ? undefined : 'tabpanel'}
				aria-labelledby={svedit.editable ? undefined : tab_id}
				hidden={tab_id === active_id ? undefined : 'until-found'}
				onbeforematch={() => (opened_id = tab_id)}
			>
				<NodeArrayProperty class="body-node-array" path={[...path, 'items', index, 'body']} />
			</div>
		{/if}
	{/each}
</Node>
