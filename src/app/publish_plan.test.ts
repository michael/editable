import { expect, it } from 'vitest';
import { plan_publish } from '../../scripts/publish-plan.js';

const day = (number: number) => ({ now: new Date(Date.UTC(2026, 0, number)), grace_days: 7 });
const site = { 'index.html': 'a', 'about.html': 'b', 'assets/1.webp': 'immutable' };

it('writes everything first, and then only what changed', () => {
	const first = plan_publish({}, site, day(1));
	expect(first.write).toEqual(Object.keys(site));
	expect(first.finished).toEqual({ files: site, unused: {} });

	const again = plan_publish(first.finished, site, day(2));
	expect(again).toMatchObject({ write: [], remove: [], is_unchanged: true });

	const edited = plan_publish(first.finished, { ...site, 'index.html': 'a2' }, day(2));
	expect(edited).toMatchObject({ write: ['index.html'], remove: [], is_unchanged: false });
});

it('writes a page named like a property every object has', () => {
	expect(plan_publish({}, { constructor: 'a' }, day(1)).write).toEqual(['constructor']);
	expect(plan_publish({ files: { constructor: 'a' } }, {}, day(1)).remove).toEqual(['constructor']);
});

it('deletes a page at once and media once it was unused for the grace period', () => {
	const { finished } = plan_publish({}, site, day(1));
	const home = { 'index.html': 'a' };

	const deleted = plan_publish(finished, home, day(2));
	expect(deleted.remove).toEqual(['about.html']);
	expect(Object.keys(deleted.finished.unused)).toEqual(['assets/1.webp']);

	const within = plan_publish(deleted.finished, home, day(8));
	expect(within).toMatchObject({ remove: [], is_unchanged: true });

	const after = plan_publish(deleted.finished, home, day(9));
	expect(after.remove).toEqual(['assets/1.webp']);
	expect(after.finished).toEqual({ files: home, unused: {} });
});

it('keeps media that is used again, without writing it again', () => {
	const { finished } = plan_publish({}, site, day(1));
	const unused = plan_publish(finished, { 'index.html': 'a' }, day(2)).finished;
	const back = plan_publish(unused, site, day(20));
	expect(back.write).toEqual(['about.html']);
	expect(back.remove).toEqual([]);
	expect(back.finished).toEqual({ files: site, unused: {} });
});

it('repairs whatever an interrupted publish left', () => {
	const { finished } = plan_publish({}, site, day(1));

	// A page that may have been uploaded is deleted when it is gone by the next publish.
	const added = plan_publish(
		finished,
		{ ...site, 'new.html': 'n', 'assets/2.webp': 'immutable' },
		day(2)
	);
	expect(plan_publish(added.started, site, day(2)).remove).toEqual(['new.html', 'assets/2.webp']);

	// A change that may have been uploaded is undone when the page is back to what it was.
	const edited = plan_publish(finished, { ...site, 'index.html': 'a2' }, day(2));
	expect(plan_publish(edited.started, site, day(2)).write).toEqual(['index.html']);

	// Files that may have been deleted are written again when they are back.
	const home = { 'index.html': 'a' };
	const deleted = plan_publish(finished, home, day(2));
	expect(plan_publish(deleted.started, site, day(2)).write).toEqual(['about.html']);
	const expired = plan_publish(deleted.finished, home, day(20));
	expect(plan_publish(expired.started, site, day(20)).write).toEqual([
		'about.html',
		'assets/1.webp'
	]);
});
