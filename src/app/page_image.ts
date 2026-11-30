import { frame_image } from '#lib/client/frame_image.js';
import { start_processing } from '#app/asset_upload.js';
import { update_media } from '#app/media.js';
import type { AppSession } from '#app/session.js';

/** The size of the page image, which services show when the page is shared (og:image). */
export const PAGE_IMAGE_WIDTH = 1200;
export const PAGE_IMAGE_HEIGHT = 630;

/**
 * Crop a newly chosen page image to what its frame shows, before the save uploads it. Services
 * crop the image file in their own way, so the file has to be the framing chosen in the editor.
 * Once cropped, the image fills its frame exactly, and a later save leaves it as it is.
 */
export async function crop_page_image(session: AppSession) {
	const path = [session.doc.document_id, 'image'];
	const node = session.get(path);
	const is_raster = !['image/svg+xml', 'image/gif'].includes(node?.mime_type);
	if (!node?.src?.startsWith('blob:') || !is_raster) return;
	const is_cropped =
		node.width === PAGE_IMAGE_WIDTH &&
		node.height === PAGE_IMAGE_HEIGHT &&
		node.scale === 1 &&
		node.focal_point_x === 0.5 &&
		node.focal_point_y === 0.5;
	if (is_cropped) return;

	const original = await (await fetch(node.src)).blob();
	const cropped = await frame_image(original, PAGE_IMAGE_WIDTH, PAGE_IMAGE_HEIGHT, node);
	const src = URL.createObjectURL(cropped);
	const tr = session.tr;
	update_media(tr, path, {
		src,
		mime_type: cropped.type,
		width: PAGE_IMAGE_WIDTH,
		height: PAGE_IMAGE_HEIGHT,
		scale: 1,
		focal_point_x: 0.5,
		focal_point_y: 0.5,
		object_fit: 'cover'
	});
	session.apply(tr);
	start_processing(src, new File([cropped], 'page-image.png', { type: cropped.type }));
}
