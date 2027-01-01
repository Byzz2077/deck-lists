/** The buttons that are shown right now, and what is drawn on them. */

import { draw, drawOverlay, type Face, toDataUrl, wrapTitle } from "../shared/draw.ts";
import type { Entry } from "../shared/format.ts";
import { type ButtonSettings, readDot } from "../shared/settings.ts";
import { type Button, entryFor, UPDATE } from "./buttons.ts";
import type { Connection } from "./connection.ts";
import { type Shown, showFace, updateFace } from "./faces.ts";
import type { Lists } from "./lists.ts";
import type { Pictures } from "./pictures.ts";
import type { Preferences } from "./preferences.ts";
import type { Profiles } from "./profiles.ts";

export interface Services {
	connection: Connection;
	lists: Lists;
	pictures: Pictures;
	preferences: Preferences;
	profiles: Profiles;
}

export class Deck {
	#services: Services;
	#visible = new Map<string, Button>();
	/** What each button shows. Pictures are large, so they are only sent again when they change. */
	#sent = new Map<string, { image: string; title: string }>();

	constructor(services: Services) {
		this.#services = services;
	}

	get(context: string): Button | undefined {
		return this.#visible.get(context);
	}

	appear(button: Button): void {
		this.#visible.set(button.context, button);
		this.#sent.delete(button.context);
	}

	disappear(context: string): void {
		this.#visible.delete(context);
		this.#sent.delete(context);
	}

	change(context: string, settings: ButtonSettings): void {
		const button = this.#visible.get(context);
		if (button) this.#visible.set(context, { ...button, settings });
	}

	entryOf(button: Button): Entry | undefined {
		const { lists, profiles } = this.#services;
		const shown = [...this.#visible.values()].filter(({ device }) => device == button.device);
		const pages = profiles.pages(button.device);
		// The saved version of a page that is shown can be older than what is on the deck.
		const others = pages.filter(({ id }) => !shown.some(({ page }) => page == id)).flatMap(({ buttons }) => buttons);
		return entryFor(
			button,
			[...shown, ...others],
			lists.get(button.settings.list)?.entries ?? [],
			pages.map(({ id }) => id),
		);
	}

	show(button: Button): Promise<Shown> {
		const { lists, pictures, preferences } = this.#services;
		const sources = { lists, pictures, dot: preferences.dot };
		const settings = { ...button.settings, dot: readDot(button.settings.dot) };
		return button.action == UPDATE ? updateFace(sources, settings) : showFace(sources, settings, this.entryOf(button));
	}

	async draw(): Promise<void> {
		await Promise.all(
			[...this.#visible.values()].map(async (button) => {
				const { face } = await this.show(button);
				// It may have been replaced while a picture was loaded.
				if (this.#visible.get(button.context) == button) this.#paint(button.context, face);
			}),
		);
	}

	#paint(context: string, face: Face): void {
		const image = toDataUrl(draw(face));
		const title = wrapTitle(face.title);
		const before = this.#sent.get(context);
		const { connection } = this.#services;
		// The overlay is also part of the image, so it never changes alone.
		if (before?.image != image) {
			const marks = drawOverlay(face);
			connection.send({ event: "setImage", context, payload: { image, overlay: marks && toDataUrl(marks), target: 0 } });
		}
		if (before?.title != title) connection.send({ event: "setTitle", context, payload: { title, target: 0 } });
		this.#sent.set(context, { image, title });
	}
}
