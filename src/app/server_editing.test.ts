import { describe, expect, it } from 'vitest';
import { check_in_editing } from './server_editing.js';

describe('check_in_editing', () => {
	it('tells a tab when another tab edits the same page', () => {
		expect(check_in_editing('site a', 'tab 1', true, 0)).toBe(false);
		expect(check_in_editing('site a', 'tab 2', true, 1_000)).toBe(true);
		expect(check_in_editing('site a', 'tab 1', true, 2_000)).toBe(true);
		expect(check_in_editing('site b', 'tab 3', true, 2_000)).toBe(false);
	});

	it('forgets a tab once it stops editing', () => {
		check_in_editing('page c', 'tab 1', true, 0);
		check_in_editing('page c', 'tab 2', true, 0);
		expect(check_in_editing('page c', 'tab 2', false, 1_000)).toBe(true);
		expect(check_in_editing('page c', 'tab 1', true, 2_000)).toBe(false);
	});

	it('forgets a tab that stopped checking in', () => {
		check_in_editing('page d', 'tab 1', true, 0);
		expect(check_in_editing('page d', 'tab 2', true, 60_000)).toBe(true);
		expect(check_in_editing('page d', 'tab 2', true, 151_000)).toBe(false);
	});
});
