<script lang="ts">
	import { update_media } from '#app/media.js';
	import { get_svedit_context } from '#app/svedit_context.js';
	import { touch_drag } from '#lib/client/touch_drag.js';

	const svedit = get_svedit_context();

	// Zoom constraints
	const MIN_SCALE = 0.1;
	const MAX_SCALE = 5.0;
	const ZOOM_STEP = 0.05;

	let { path, is_mouse_down, anchor_style } = $props();

	let media_node = $derived(svedit.session.get(path));
	let controls_ref = $state(null);
	let container_width = $state(0);
	let container_height = $state(0);

	// Track last pointer position for delta computation
	let last_x = 0;
	let last_y = 0;

	// Two-step arm mode:
	// 1) Initial click/drag should be pure DOM selection (no panning).
	// 2) After pointerup with stable property selection, arm panning for next drag.
	let pan_mode_armed = $state(false);

	// ResizeObserver tracks actual container dimensions (covers aspect ratio
	// changes, max-width changes, window resizes, etc.)
	$effect(() => {
		const el = controls_ref;
		if (!el) return;

		const ro = new ResizeObserver((entries) => {
			for (const entry of entries) {
				container_width = entry.contentRect.width;
				container_height = entry.contentRect.height;
			}
		});
		ro.observe(el);
		return () => ro.disconnect();
	});

	// At scale 1, panning only helps when the aspect ratios differ: a covered
	// image overflows on one axis, a contained one leaves space to position it in.
	let can_pan = $derived.by(() => {
		const { scale, width, height } = media_node;
		if (!controls_ref || !width || !height || container_width === 0 || container_height === 0)
			return false;
		if (scale !== 1.0) return true;
		return Math.abs(width / height - container_width / container_height) > 0.01;
	});

	function apply_pan_delta(client_x, client_y) {
		const rect = controls_ref.getBoundingClientRect();
		const dx = ((client_x - last_x) / rect.width) * -1;
		const dy = ((client_y - last_y) / rect.height) * -1;

		const new_focal_point_x = Math.min(Math.max(media_node.focal_point_x - dx, 0), 1);
		const new_focal_point_y = Math.min(Math.max(media_node.focal_point_y - dy, 0), 1);

		const tr = svedit.session.tr;
		update_media(tr, path, { focal_point_x: new_focal_point_x, focal_point_y: new_focal_point_y });
		svedit.session.apply(tr, { batch: true });

		last_x = client_x;
		last_y = client_y;
	}

	function handle_double_click() {
		const tr = svedit.session.tr;
		update_media(tr, path, {
			scale: 1.0,
			object_fit: media_node.object_fit === 'cover' ? 'contain' : 'cover'
		});
		svedit.session.apply(tr, { batch: true });
	}

	// The controls are an overlay outside the media's own ancestors, so the page still scrolls
	// vertically beneath them, but a horizontal scroll or swipe, such as through a carousel, would
	// get stuck. Pass it on to the nearest horizontally scrolling element beneath the pointer.
	function scroller_beneath(client_x: number, client_y: number) {
		if (!controls_ref) return null;
		controls_ref.style.pointerEvents = 'none';
		let element = document.elementFromPoint(client_x, client_y);
		controls_ref.style.pointerEvents = '';
		while (
			element &&
			!(
				element.scrollWidth > element.clientWidth &&
				/auto|scroll/.test(getComputedStyle(element).overflowX)
			)
		) {
			element = element.parentElement;
		}
		return element;
	}

	function scroll_beneath(e: WheelEvent) {
		// Trackpads drift sideways while scrolling vertically, so only a mostly horizontal scroll counts.
		const delta_x = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
		const scroller = delta_x ? scroller_beneath(e.clientX, e.clientY) : null;
		if (!scroller) return;
		e.preventDefault();
		scroller.scrollBy({ left: delta_x, behavior: 'instant' });
	}

	// Swipes that don't hold to pan scroll the element beneath along with the finger.
	let swipe_scroller: Element | null = null;
	let swipe_x = 0;
	let swipe_y = 0;

	function handle_touch_start(e: TouchEvent) {
		const touch = e.touches[0];
		swipe_scroller = e.touches.length === 1 ? scroller_beneath(touch.clientX, touch.clientY) : null;
		swipe_x = touch.clientX;
		swipe_y = touch.clientY;
	}

	function handle_touch_move(e: TouchEvent) {
		const touch = e.touches[0];
		const delta_x = touch.clientX - swipe_x;
		const delta_y = touch.clientY - swipe_y;
		swipe_x = touch.clientX;
		swipe_y = touch.clientY;
		if (!swipe_scroller || is_panning || Math.abs(delta_x) <= Math.abs(delta_y)) return;
		swipe_scroller.scrollBy({ left: -delta_x, behavior: 'instant' });
	}

	function handle_wheel(e: WheelEvent) {
		// Only zoom when meta (Cmd) or ctrl key is held, otherwise let the page scroll
		if (!e.metaKey && !e.ctrlKey) return scroll_beneath(e);
		e.preventDefault();
		const zoom_delta = e.deltaY < 0 ? ZOOM_STEP : -ZOOM_STEP;

		const current_scale = media_node.scale;
		const next_scale = current_scale + zoom_delta;
		const crosses_one =
			(current_scale < 1.0 && next_scale > 1.0) || (current_scale > 1.0 && next_scale < 1.0);
		const is_close_to_one = Math.abs(next_scale - 1.0) <= ZOOM_STEP;

		const snapped_scale = crosses_one || is_close_to_one ? 1.0 : next_scale;

		const tr = svedit.session.tr;
		update_media(tr, path, { scale: Math.min(Math.max(snapped_scale, MIN_SCALE), MAX_SCALE) });
		svedit.session.apply(tr, { batch: true });
	}

	function handle_pointer_down(e: PointerEvent) {
		// The controls cover the selected property and intercept its native click.
		// Keep focus on the canvas so Svedit can restore its native selection.
		if (e.pointerType !== 'touch') e.preventDefault();
		if (!svedit.canvas_focused) svedit.focus_canvas();
	}

	let is_panning = false;
	const pan_drag = touch_drag({
		should_start: () => can_pan,
		on_down(client_x, client_y) {
			is_panning = true;
			last_x = client_x;
			last_y = client_y;
		},
		on_move(client_x, client_y) {
			if (!can_pan) return;
			apply_pan_delta(client_x, client_y);
		},
		on_up() {
			is_panning = false;
		}
	});
</script>

<!-- Either the pan mode is armed (after a pointer selection) or there's no pointer involved -->
{#if pan_mode_armed || !is_mouse_down}
	<div
		bind:this={controls_ref}
		class="media-controls"
		style={anchor_style}
		oncontextmenu={(e) => e.preventDefault()}
		onpointerdowncapture={handle_pointer_down}
		ondblclick={handle_double_click}
		onwheel={handle_wheel}
		ontouchstart={handle_touch_start}
		ontouchmove={handle_touch_move}
		{@attach pan_drag}
		role="button"
		tabindex="0"
	>
		{#if can_pan}
			<div
				class="marker"
				style={`left: ${media_node.focal_point_x * 100}%; top: ${media_node.focal_point_y * 100}%;`}
			></div>
		{/if}
	</div>
{/if}

<style>
	.media-controls {
		position: absolute;
		top: anchor(top);
		left: anchor(left);
		bottom: anchor(bottom);
		right: anchor(right);

		pointer-events: auto;
		/* Horizontal swipes are passed on to the scroller beneath, so the browser must not pan the
		page sideways at the same time. */
		touch-action: pan-y pinch-zoom;
		cursor: grab;
		z-index: 10;
	}

	.media-controls:global(.dragging) {
		cursor: grabbing;
	}

	.media-controls:global(.touch-locked) {
		outline: 2px solid var(--editing, oklch(55.8% 0.185 282));
		outline-offset: -2px;
	}

	.marker {
		position: absolute;
		width: max(5%, 20px);
		max-width: 20%;
		aspect-ratio: 1/1;
		transform: translate(-50%, -50%);
		pointer-events: none;
		mix-blend-mode: difference;
		border: 2px solid var(--editing);
		border-radius: 50%;
	}

	/* Center crosshair - horizontal line */
	.marker::before {
		content: '';
		position: absolute;
		left: 50%;
		top: 50%;
		width: 150%;
		height: 2px;
		background: var(--editing);
		transform: translate(-50%, -50%);
	}

	/* Center crosshair - vertical line */
	.marker::after {
		content: '';
		position: absolute;
		left: 50%;
		top: 50%;
		width: 2px;
		height: 150%;
		background: var(--editing);
		transform: translate(-50%, -50%);
	}
</style>
