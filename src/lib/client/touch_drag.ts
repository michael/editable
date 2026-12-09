import type { Attachment } from 'svelte/attachments';

// --- Global cursor lock ---
// Injects a single shared <style> into <head> that forces a cursor on every
// element via `!important`.  Used by drag handles and pan controls so the
// cursor stays locked even when the pointer leaves the drag zone.

let _cursor_style: HTMLStyleElement | null = null;

/**
 * Lock the cursor globally to the given CSS cursor value (e.g. 'ew-resize', 'grabbing').
 */
export function lock_cursor(cursor: string) {
	if (!_cursor_style) {
		_cursor_style = document.createElement('style');
		document.head.appendChild(_cursor_style);
	}
	_cursor_style.textContent = `* { cursor: ${cursor} !important; }`;
}

/** Remove the global cursor lock. */
export function unlock_cursor() {
	if (_cursor_style) {
		_cursor_style.remove();
		_cursor_style = null;
	}
}

/**
 * Touch-aware drag attachment.
 *
 * Mouse/pen: drag starts immediately on pointerdown.
 * Touch: user must hold still for 300ms before drag activates
 * (disambiguates from page scroll).
 *
 * Toggles CSS classes on the element automatically:
 *   .dragging     — while actively dragging (mouse or touch)
 *   .touch-locked — once the touch hold threshold passes
 *
 * With `touch_through`, the element lets touches through to what lies beneath (with
 * `pointer-events: none` on touch screens), so swipes scroll natively. Touches are then watched on
 * the window, and a hold within the element's bounds starts the drag, unless it starts on a button,
 * a link, or another touch_drag element, such as a resize handle, which keep their own touches.
 *
 * Usage:
 *
 *   <div {@attach touch_drag({ on_move, on_down, on_up })}>
 */
export function touch_drag(callbacks: {
	should_start?: () => boolean;
	on_down?: (client_x: number, client_y: number) => void;
	on_move: (client_x: number, client_y: number) => void;
	on_up?: () => void;
	touch_through?: boolean;
}): Attachment<HTMLElement> {
	const HOLD_MS = 300;
	const MOVE_TOL = 8;

	return (node: HTMLElement) => {
		let dragging = false;
		let locked = false;
		let timer: ReturnType<typeof setTimeout> | null = null;
		let start_x = 0;
		let start_y = 0;

		function set_dragging(v: boolean) {
			dragging = v;
			node.classList.toggle('dragging', v);
		}

		function set_locked(v: boolean) {
			locked = v;
			node.classList.toggle('touch-locked', v);
		}

		function can_start() {
			return !callbacks.should_start || callbacks.should_start();
		}

		function end_drag() {
			const was = dragging;
			clear_timer();
			set_locked(false);
			set_dragging(false);
			if (was) callbacks.on_up?.();
		}

		function clear_timer() {
			if (timer) {
				clearTimeout(timer);
				timer = null;
			}
		}

		// --- Pointer (mouse / pen — immediate) ---

		function on_pointer_down(e: PointerEvent) {
			if (e.pointerType === 'touch' || !can_start()) return;
			e.preventDefault();
			e.stopPropagation();
			set_dragging(true);
			callbacks.on_down?.(e.clientX, e.clientY);
		}

		function on_pointer_move(e: PointerEvent) {
			if (e.pointerType === 'touch' || !dragging) return;
			callbacks.on_move(e.clientX, e.clientY);
		}

		function on_pointer_up(e: PointerEvent) {
			if (e?.pointerType === 'touch' || !dragging) return;
			set_dragging(false);
			callbacks.on_up?.();
		}

		// --- Touch (hold-then-drag) ---

		function on_touch_start(e: TouchEvent) {
			if (e.touches.length !== 1 || !can_start()) return;
			const t = e.touches[0];
			if (callbacks.touch_through) {
				if (e.target instanceof Element && e.target.closest('button, a[href], [data-touch-drag]'))
					return;
				const rect = node.getBoundingClientRect();
				const inside =
					t.clientX >= rect.left &&
					t.clientX <= rect.right &&
					t.clientY >= rect.top &&
					t.clientY <= rect.bottom;
				if (!inside) return;
			}
			start_x = t.clientX;
			start_y = t.clientY;
			clear_timer();
			timer = setTimeout(() => {
				timer = null;
				set_locked(true);
				set_dragging(true);
				callbacks.on_down?.(start_x, start_y);
			}, HOLD_MS);
		}

		function on_touch_move(e: TouchEvent) {
			if (e.touches.length !== 1) {
				end_drag();
				return;
			}
			const t = e.touches[0];
			if (!locked) {
				if (
					timer &&
					(Math.abs(t.clientX - start_x) > MOVE_TOL || Math.abs(t.clientY - start_y) > MOVE_TOL)
				) {
					clear_timer();
				}
				return;
			}
			e.preventDefault();
			callbacks.on_move(t.clientX, t.clientY);
		}

		// A long press on what lies beneath would open its context menu instead of dragging.
		function on_context_menu(e: Event) {
			if (timer || locked) e.preventDefault();
		}

		// --- Bind ---

		const touch_target = callbacks.touch_through ? window : node;
		node.dataset.touchDrag = '';
		node.addEventListener('pointerdown', on_pointer_down);
		touch_target.addEventListener('touchstart', on_touch_start, { passive: true });
		touch_target.addEventListener('touchmove', on_touch_move, { passive: false });
		touch_target.addEventListener('touchend', end_drag);
		touch_target.addEventListener('touchcancel', end_drag);
		if (callbacks.touch_through) window.addEventListener('contextmenu', on_context_menu);
		window.addEventListener('pointermove', on_pointer_move);
		window.addEventListener('pointerup', on_pointer_up);

		return () => {
			end_drag();
			node.removeEventListener('pointerdown', on_pointer_down);
			touch_target.removeEventListener('touchstart', on_touch_start);
			touch_target.removeEventListener('touchmove', on_touch_move);
			touch_target.removeEventListener('touchend', end_drag);
			touch_target.removeEventListener('touchcancel', end_drag);
			window.removeEventListener('contextmenu', on_context_menu);
			window.removeEventListener('pointermove', on_pointer_move);
			window.removeEventListener('pointerup', on_pointer_up);
		};
	};
}
