import { describe, expect, it } from 'vitest';
import { frame_rect } from './frame_image.js';

const centered = { focal_point_x: 0.5, focal_point_y: 0.5, scale: 1 };

describe('frame_rect', () => {
	it('covers the frame, centered on the focal point', () => {
		// A 2000 × 2000 image covers a 1200 × 630 frame at 1200 × 1200, cut evenly top and bottom.
		expect(frame_rect(2000, 2000, 1200, 630, { ...centered, object_fit: 'cover' })).toEqual({
			left: 0,
			top: -285,
			width: 1200,
			height: 1200
		});
	});

	it('moves the crop toward the focal point', () => {
		const rect = frame_rect(2000, 2000, 1200, 630, {
			...centered,
			object_fit: 'cover',
			focal_point_y: 0
		});
		expect(rect.top).toBeCloseTo(0);
	});

	it('zooms around the focal point', () => {
		const rect = frame_rect(2000, 2000, 1200, 630, { ...centered, object_fit: 'cover', scale: 2 });
		expect(rect).toEqual({ left: -600, top: -885, width: 2400, height: 2400 });
	});

	it('fits the whole image inside the frame for contain', () => {
		expect(frame_rect(2000, 2000, 1200, 630, { ...centered, object_fit: 'contain' })).toEqual({
			left: 285,
			top: 0,
			width: 630,
			height: 630
		});
	});
});
