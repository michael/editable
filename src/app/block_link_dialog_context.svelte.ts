import { createContext } from 'svelte';
import type { DocumentPath } from 'svedit';
import type { AnchorRename } from './anchor_renames.js';

export type BlockLinkTarget = {
	/** The node array that holds the block. */
	path: DocumentPath;
	index: number;
	/** False in a translation, where blocks keep the ids of the main language. */
	can_rename: boolean;
	/** Called once the link is on the clipboard, with the rename when the block got a new name. */
	on_copied?: (name: string, rename: AnchorRename | null) => void;
};

export type BlockLinkDialog = ReturnType<typeof create_block_link_dialog>;

export const [get_block_link_dialog, set_block_link_dialog] = createContext<BlockLinkDialog>();

/**
 * Shared state for the Copy link to block dialog, which is rendered once by Overlays and opened by
 * the copy link to block command.
 */
export function create_block_link_dialog() {
	const state = $state({ target: null as BlockLinkTarget | null });

	return {
		get state() {
			return state;
		},
		open(target: BlockLinkTarget) {
			state.target = target;
		},
		close() {
			state.target = null;
		}
	};
}
