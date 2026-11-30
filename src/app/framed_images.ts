import { update_media } from '#app/media.js';
import { ASSET_BASE } from '#app/config.js';
import { site } from '#app/client_site.js';
import { resolve_href } from '#app/document_links.js';
import { frame_image } from '#lib/client/frame_image.js';
import { start_processing } from '#app/asset_upload.js';
import type { AppSession } from '#app/session.js';
import type { DocumentNode, DocumentPath } from 'svedit';

/**
 * Images that services and browsers take as a file and show in a fixed shape: the page image
 * when the page is shared (og:image), and the site's favicon. Each is cropped to that shape.
 */
const FRAMED_IMAGES = [
	{ property: ['image'], width: 1200, height: 630 },
	{ property: ['nav', 'favicon'], width: 512, height: 512 }
];

/**
 * Crop the framed images to what their frames show, before the save uploads them, however they
 * were chosen. Services crop an image file in their own way, so the file has to be the framing
 * chosen in the editor. A cropped image fills its frame, and a later save leaves it as it is.
 */
export async function crop_framed_images(session: AppSession) {
	for (const { property, width, height } of FRAMED_IMAGES) {
		await crop_image(session, [session.doc.document_id, ...property], width, height);
	}
}

/** Whether an image fills a frame of `width` × `height` as it is, the way a crop leaves it. */
function fills_frame(node: DocumentNode, width: number, height: number) {
	return (
		Math.abs(node.width / node.height - width / height) < 0.01 &&
		node.scale === 1 &&
		node.focal_point_x === 0.5 &&
		node.focal_point_y === 0.5
	);
}

async function crop_image(session: AppSession, path: DocumentPath, width: number, height: number) {
	const node = session.get(path);
	const is_raster = !['image/svg+xml', 'image/gif'].includes(node?.mime_type);
	if (!node?.src || !is_raster || fills_frame(node, width, height)) return;

	const url = node.src.startsWith('blob:')
		? node.src
		: resolve_href(`${ASSET_BASE}/${node.src}`, site);
	const original = await (await fetch(url)).blob();
	const cropped = await frame_image(original, width, height, node);
	const src = URL.createObjectURL(cropped.blob);
	// The crop looks just like the framed image, so it replaces it decoded, without a blank moment.
	const preload = new Image();
	preload.src = src;
	await preload.decode();
	const tr = session.tr;
	update_media(tr, path, {
		src,
		mime_type: cropped.blob.type,
		width: cropped.width,
		height: cropped.height,
		scale: 1,
		focal_point_x: 0.5,
		focal_point_y: 0.5,
		object_fit: 'cover'
	});
	session.apply(tr);
	start_processing(src, new File([cropped.blob], 'framed-image.png', { type: cropped.blob.type }));
}
