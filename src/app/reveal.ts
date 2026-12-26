import type { Attachment } from 'svelte/attachments';

// Attachment that adds a 'revealed' class when the element scrolls into view.
// Usage: <div {@attach reveal()}>...</div>
// Optionally pass a custom threshold: <div {@attach reveal({ threshold: 0.2 })}>...</div>
// Optionally pass a delay (ms): <div {@attach reveal({ delay: 200 })}>...</div>

export function reveal(
	options: { threshold?: number; once?: boolean; delay?: number } = {}
): Attachment<HTMLElement> {
	const { threshold = 0.1, once = true, delay = 0 } = options;

	return (node) => {
		node.classList.add('reveal-hidden');

		let timeout_id: ReturnType<typeof setTimeout> | undefined;

		const observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (entry.isIntersecting) {
						if (delay > 0) {
							timeout_id = setTimeout(() => {
								node.classList.remove('reveal-hidden');
								node.classList.add('revealed');
							}, delay);
						} else {
							node.classList.remove('reveal-hidden');
							node.classList.add('revealed');
						}
						if (once) {
							observer.unobserve(node);
						}
					} else if (!once) {
						clearTimeout(timeout_id);
						node.classList.remove('revealed');
						node.classList.add('reveal-hidden');
					}
				}
			},
			{ threshold }
		);

		observer.observe(node);

		return () => {
			clearTimeout(timeout_id);
			observer.disconnect();
		};
	};
}
