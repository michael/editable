import { describe, expect, it } from 'vitest';
import { check_in_editing } from './server_editing.js';

describe('check_in_editing', () => {
	it('tells a tab when another one started editing the page first', () => {
		expect(check_in_editing('site a', 'tab 1', true, 0)).toBe(false);
		expect(check_in_editing('site a', 'tab 2', true, 1_000)).toBe(true);
		expect(check_in_editing('site a', 'tab 1', true, 2_000)).toBe(false);
		expect(check_in_editing('site b', 'tab 3', true, 2_000)).toBe(false);
		expect(check_in_editing('site a', 'tab 4', true, 3_000)).toBe(true);
	});

	it('hands the page to the next tab once the first stops editing', () => {
		check_in_editing('page c', 'tab 1', true, 0);
		check_in_editing('page c', 'tab 2', true, 1_000);
		expect(check_in_editing('page c', 'tab 1', false, 2_000)).toBe(false);
		expect(check_in_editing('page c', 'tab 2', true, 3_000)).toBe(false);
	});

	it('forgets a tab that stopped checking in', () => {
		check_in_editing('page d', 'tab 1', true, 0);
		expect(check_in_editing('page d', 'tab 2', true, 60_000)).toBe(true);
		expect(check_in_editing('page d', 'tab 2', true, 151_000)).toBe(false);
	});

	it('forgets the page a tab was editing once it checks in from another', () => {
		check_in_editing('page e', 'tab 5', true, 200_000);
		check_in_editing('page e', 'tab 6', true, 201_000);
		expect(check_in_editing('page f', 'tab 5', true, 202_000)).toBe(false);
		expect(check_in_editing('page e', 'tab 6', true, 203_000)).toBe(false);
	});
});
