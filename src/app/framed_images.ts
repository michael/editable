import { frame_image } from '#lib/client/frame_image.js';
import { start_processing } from '#app/asset_upload.js';
import { update_media } from '#app/media.js';
import type { AppSession } from '#app/session.js';
import type { DocumentPath } from 'svedit';

/**
 * Images that services and browsers take as a file and show in a fixed shape: the page image
 * when the page is shared (og:image), and the site's favicon. Each is cropped to that shape.
 */
const FRAMED_IMAGES = [
	{ property: ['image'], width: 1200, height: 630 },
	{ property: ['nav', 'favicon'], width: 512, height: 512 }
];

/**
 * Crop newly chosen framed images to what their frames show, before the save uploads them.
 * Services crop an image file in their own way, so the file has to be the framing chosen in the
 * editor. Once cropped, an image fills its frame exactly, and a later save leaves it as it is.
 */
export async function crop_framed_images(session: AppSession) {
	for (const { property, width, height } of FRAMED_IMAGES) {
		await crop_image(session, [session.doc.document_id, ...property], width, height);
	}
}

async function crop_image(session: AppSession, path: DocumentPath, width: number, height: number) {
	const node = session.get(path);
	const is_raster = !['image/svg+xml', 'image/gif'].includes(node?.mime_type);
	if (!node?.src?.startsWith('blob:') || !is_raster) return;
	const is_cropped =
		node.width === width &&
		node.height === height &&
		node.scale === 1 &&
		node.focal_point_x === 0.5 &&
		node.focal_point_y === 0.5;
	if (is_cropped) return;

	const original = await (await fetch(node.src)).blob();
	const cropped = await frame_image(original, width, height, node);
	const src = URL.createObjectURL(cropped);
	const tr = session.tr;
	update_media(tr, path, {
		src,
		mime_type: cropped.type,
		width,
		height,
		scale: 1,
		focal_point_x: 0.5,
		focal_point_y: 0.5,
		object_fit: 'cover'
	});
	session.apply(tr);
	start_processing(src, new File([cropped], 'framed-image.png', { type: cropped.type }));
}
