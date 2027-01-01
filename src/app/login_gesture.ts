/**
 * How visitors on a touch device reach the login, which others open with ⌘ E: by holding the page
 * at its end for a second. Returns a function that stops listening.
 */
export function login_gesture(open_login: () => void) {
	let started_at_page_end = false;
	let timeout: ReturnType<typeof setTimeout> | undefined;

	const is_at_page_end = () =>
		window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;

	function stop() {
		clearTimeout(timeout);
		timeout = undefined;
	}

	function check() {
		if (!started_at_page_end) return;
		if (!is_at_page_end()) return stop();
		timeout ??= setTimeout(() => {
			end();
			open_login();
		}, 1000);
	}

	function end() {
		started_at_page_end = false;
		stop();
	}

	function start() {
		started_at_page_end = window.matchMedia('(pointer: coarse)').matches && is_at_page_end();
		check();
	}

	const listeners = {
		scroll: check,
		touchstart: start,
		touchmove: check,
		touchend: end,
		touchcancel: end
	};
	for (const [type, listener] of Object.entries(listeners))
		window.addEventListener(type, listener, { passive: true });
	return () => {
		stop();
		for (const [type, listener] of Object.entries(listeners))
			window.removeEventListener(type, listener);
	};
}
