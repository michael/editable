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

/**
 * Draw an image as a frame of `width` × `height` pixels shows it. A crop never enlarges the
 * image: when the frame would, a smaller frame of the same shape is drawn instead.
 */
export async function frame_image(
	blob: Blob,
	width: number,
	height: number,
	framing: Framing
): Promise<{ blob: Blob; width: number; height: number }> {
	const image = await createImageBitmap(blob);
	const rect = frame_rect(image.width, image.height, width, height, framing);
	const shrink = Math.min(1, image.width / rect.width);
	const canvas = new OffscreenCanvas(Math.round(width * shrink), Math.round(height * shrink));
	canvas
		.getContext('2d')!
		.drawImage(
			image,
			rect.left * shrink,
			rect.top * shrink,
			rect.width * shrink,
			rect.height * shrink
		);
	image.close();
	const result = await canvas.convertToBlob({ type: 'image/png' });
	return { blob: result, width: canvas.width, height: canvas.height };
}
