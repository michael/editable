export type Framing = {
	object_fit: string;
	focal_point_x: number;
	focal_point_y: number;
	scale: number;
};

/**
 * Where an image of `image_width` × `image_height` pixels lands in a frame of `width` × `height`,
 * with the same object-fit, object-position at the focal point, and scale around it as the Image
 * component's CSS.
 */
export function frame_rect(
	image_width: number,
	image_height: number,
	width: number,
	height: number,
	{ object_fit, focal_point_x, focal_point_y, scale }: Framing
) {
	const fit = object_fit === 'cover' ? Math.max : Math.min;
	const size = fit(width / image_width, height / image_height) * scale;
	return {
		left: (width - image_width * size) * focal_point_x,
		top: (height - image_height * size) * focal_point_y,
		width: image_width * size,
		height: image_height * size
	};
}

/** Draw an image as a frame of `width` × `height` pixels shows it, and return it as a PNG. */
export async function frame_image(
	blob: Blob,
	width: number,
	height: number,
	framing: Framing
): Promise<Blob> {
	const image = await createImageBitmap(blob);
	const rect = frame_rect(image.width, image.height, width, height, framing);
	const canvas = new OffscreenCanvas(width, height);
	canvas.getContext('2d')!.drawImage(image, rect.left, rect.top, rect.width, rect.height);
	image.close();
	return canvas.convertToBlob({ type: 'image/png' });
}
