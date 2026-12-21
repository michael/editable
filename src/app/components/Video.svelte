<script lang="ts">
	import { ASSET_BASE } from '#app/config.js';
	import { site } from '#app/client_site.js';
	import { resolve_href } from '#app/document_links.js';

	import type { PreviewMediaNode } from '#app/page_metadata.js';

	let { node, editable = false }: { node: PreviewMediaNode; editable?: boolean } = $props();

	// Determine if src is a blob URL (unsaved), a saved asset id, or empty
	let is_blob = $derived(node.src?.startsWith('blob:'));
	let is_saved = $derived(node.src && !is_blob);
	let assets = $derived(resolve_href(ASSET_BASE, site));

	// Resolve the display URL and the saved video's derived poster URL.
	let display_src = $derived(is_blob ? node.src : is_saved ? `${assets}/${node.src}` : '');
	let poster_src = $derived(
		is_saved ? `${assets}/${node.src.slice(0, node.src.lastIndexOf('.'))}/poster.webp` : ''
	);

	// Apply scale to video (same as Image.svelte)
	let video_style = $derived(`
		object-position: ${node.focal_point_x * 100}% ${node.focal_point_y * 100}%;
		transform: scale(${node.scale});
		transform-origin: ${node.focal_point_x * 100}% ${node.focal_point_y * 100}%;
		object-fit: ${node.object_fit};
	`);

	let video_el = $state<HTMLVideoElement | null>(null);
	let is_fullscreen = $state(false);

	function loop_silently(v: HTMLVideoElement) {
		if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return v.pause();
		v.muted = true;
		v.play().catch(() => {});
	}

	// Silent loops load and play only while in view.
	function loop_in_view(v: HTMLVideoElement) {
		// A new source stops playback, so start over.
		if (!display_src) return;
		const observer = new IntersectionObserver((entries) => {
			if (entries.at(-1)?.isIntersecting) loop_silently(v);
			else v.pause();
		});
		observer.observe(v);
		return () => observer.disconnect();
	}

	// Editing takes the controls away, so nothing may keep playing with sound.
	$effect(() => {
		if (editable && node.play_with_sound) video_el?.pause();
	});

	function enter_fullscreen(e: MouseEvent) {
		const v = video_el;
		// Linked videos belong to the enclosing link's click action.
		if (editable || !v || is_fullscreen || v.closest('a[href]')) return;
		e.preventDefault();

		// Enable controls and unmute for fullscreen experience
		v.controls = true;
		v.muted = false;

		if (v.requestFullscreen) {
			v.requestFullscreen();
		} else if ((v as any).webkitEnterFullscreen) {
			(v as any).webkitEnterFullscreen();
		} else if ((v as any).webkitRequestFullscreen) {
			(v as any).webkitRequestFullscreen();
		}
	}

	// Listen for fullscreen exit events and restore inline state.
	$effect(() => {
		const v = video_el;
		if (!v || node.play_with_sound) return;

		function resume_inline() {
			if (!v) return;
			is_fullscreen = false;
			v.controls = false;
			loop_silently(v);

			// iOS pauses the video again ~200-400ms after the initial play succeeds,
			// so retry once after 500ms
			setTimeout(() => {
				if (v?.paused) loop_silently(v);
			}, 500);
		}

		// Standard Fullscreen API (Chrome, Firefox, Safari desktop)
		function handle_fullscreen_change() {
			if (!v) return;
			const fs = document.fullscreenElement || (document as any).webkitFullscreenElement;
			if (fs === v) {
				is_fullscreen = true;
			} else if (!fs && is_fullscreen) {
				resume_inline();
			}
		}

		// iOS Safari fires this on the video element itself
		function handle_webkit_end_fullscreen() {
			resume_inline();
		}

		// Track fullscreen entry on iOS
		function handle_webkit_begin_fullscreen() {
			is_fullscreen = true;
		}

		v.addEventListener('webkitbeginfullscreen', handle_webkit_begin_fullscreen);
		document.addEventListener('fullscreenchange', handle_fullscreen_change);
		document.addEventListener('webkitfullscreenchange', handle_fullscreen_change);
		v.addEventListener('webkitendfullscreen', handle_webkit_end_fullscreen);

		return () => {
			document.removeEventListener('fullscreenchange', handle_fullscreen_change);
			document.removeEventListener('webkitfullscreenchange', handle_fullscreen_change);
			v.removeEventListener('webkitbeginfullscreen', handle_webkit_begin_fullscreen);
			v.removeEventListener('webkitendfullscreen', handle_webkit_end_fullscreen);
		};
	});
</script>

{#if display_src}
	<video
		bind:this={video_el}
		contenteditable="false"
		src={display_src}
		poster={poster_src || undefined}
		aria-label={node.alt}
		width={node.width}
		height={node.height}
		style={video_style}
		controls={node.play_with_sound && !editable}
		muted={!node.play_with_sound}
		loop={!node.play_with_sound}
		playsinline
		disablepictureinpicture={!node.play_with_sound}
		preload="metadata"
		onclick={node.play_with_sound ? undefined : enter_fullscreen}
		{@attach !node.play_with_sound && loop_in_view}
		class="block size-full [a[href]_&]:cursor-[inherit]"
		class:cursor-zoom-in={!editable && !is_fullscreen && !node.play_with_sound}
	></video>
{/if}
