// What a publish has to do, from the list of files the last one kept in the bucket.
//
// The list maps each file to the hash of its content, to 'immutable' when its name changes with its
// content, or to '' when a publish was about to write or delete it. Such a file may be there, old,
// or gone, whatever stopped that publish, so it is written or deleted again.

/** @typedef {{ files: Record<string, string>, unused: Record<string, string> }} Published */

const DAY = 24 * 60 * 60 * 1000;

/**
 * @param {Partial<Published>} previous the list as last saved
 * @param {Record<string, string>} current every file the site has now, like in the list
 * @param {{ now: Date, grace_days: number }} options
 */
export function plan_publish({ files = {}, unused = {} }, current, { now, grace_days }) {
	const is_gone = (file) => !Object.hasOwn(current, file);
	const is_expired = (file) => now.getTime() - Date.parse(unused[file]) >= grace_days * DAY;

	const write = Object.keys(current).filter(
		(file) => files[file] !== current[file] && !Object.hasOwn(unused, file)
	);
	// Open tabs and cached pages may still load scripts and media, so those stay for a while.
	const newly_unused = Object.keys(files).filter(
		(file) => is_gone(file) && files[file] === 'immutable'
	);
	const still_unused = Object.keys(unused).filter((file) => is_gone(file) && !is_expired(file));
	const remove = [
		...Object.keys(files).filter((file) => is_gone(file) && files[file] !== 'immutable'),
		...Object.keys(unused).filter((file) => is_gone(file) && is_expired(file))
	];

	const pending = Object.fromEntries([...write, ...remove].map((file) => [file, '']));
	return {
		write,
		remove,
		is_unchanged:
			!write.length &&
			!remove.length &&
			!newly_unused.length &&
			still_unused.length === Object.keys(unused).length,
		/** The list to save before anything is written or deleted. */
		started: {
			files: { ...files, ...pending },
			unused: Object.fromEntries(Object.entries(unused).filter(([file]) => !remove.includes(file)))
		},
		/** The list to save once everything is. */
		finished: {
			files: current,
			unused: Object.fromEntries([
				...still_unused.map((file) => [file, unused[file]]),
				...newly_unused.map((file) => [file, now.toISOString()])
			])
		}
	};
}
