/** Tells the settings pages that are open what is going on. */

import type { ListStatus, SettingsState } from "../shared/settings.ts";
import type { Deck, Services } from "./deck.ts";
import { listTitle } from "./faces.ts";

export class Inspectors {
	#services: Services;
	#deck: Deck;
	#canOpenPages: boolean;
	#open = new Set<string>();

	constructor(services: Services, deck: Deck, canOpenPages: boolean) {
		this.#services = services;
		this.#deck = deck;
		this.#canOpenPages = canOpenPages;
	}

	async open(context: string): Promise<void> {
		this.#open.add(context);
		await this.#report(context);
	}

	close(context: string): void {
		this.#open.delete(context);
	}

	async report(): Promise<void> {
		await Promise.all([...this.#open].map((context) => this.#report(context)));
	}

	async #report(context: string): Promise<void> {
		const button = this.#deck.get(context);
		if (!button) return;
		const { connection, lists, preferences, profiles } = this.#services;
		const { face, pictureProblem } = await this.#deck.show(button);
		const state: SettingsState = {
			type: "state",
			folder: lists.folder,
			lists: this.#status(),
			dot: preferences.dot,
			pages: profiles.pages(button.device).map(({ id, name }) => ({ id, name })),
			canOpenPages: this.#canOpenPages,
			face,
			pictureProblem,
		};
		connection.send({ event: "sendToPropertyInspector", action: button.action, context, payload: state });
	}

	#status(): ListStatus[] {
		const { lists, preferences } = this.#services;
		return lists.all().map((list) => {
			const problem = lists.problem(list);
			return {
				name: list.name,
				title: listTitle(list),
				ready: list.ready,
				minutes: preferences.minutes(list.name),
				limit: preferences.limit(list.name),
				running: list.running,
				entries: (list.entries ?? []).map(({ id, title }) => ({ id, title })),
				checked: list.checked,
				next: lists.next(list),
				problem: list.retrying ? "It failed once, and is tried again in a minute" : problem?.message,
				log: problem?.log,
			};
		});
	}
}
