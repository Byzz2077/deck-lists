/** Runs something again if it was asked for while it was running. Many requests at once only lead to one more round. */
export function coalesce(work: () => Promise<void>): () => Promise<void> {
	let running = false;
	let again = false;
	return async () => {
		again = true;
		if (running) return;
		running = true;
		try {
			while (again) {
				again = false;
				await work();
			}
		} finally {
			// A mistake in one round must not stop all later ones.
			running = false;
		}
	};
}

/** Runs something once nobody has asked for it for a while. */
export function settle(work: () => void): (delay: number) => void {
	let timer: NodeJS.Timeout | undefined;
	return (delay) => {
		clearTimeout(timer);
		timer = setTimeout(work, delay);
	};
}
