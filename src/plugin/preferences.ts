import { DEFAULT_DOT, type DotStyle, type PluginSettings, readDot } from "../shared/settings.ts";

/** Settings that belong to the whole plugin. OpenDeck keeps them. */
export class Preferences {
	#settings: PluginSettings = {};
	#save: (settings: PluginSettings) => void;

	constructor(save: (settings: PluginSettings) => void) {
		this.#save = save;
	}

	/** Takes over what OpenDeck has saved. */
	load(settings: PluginSettings): void {
		this.#settings = settings;
	}

	/** How often a list is updated, or 0 if that is only done by hand. */
	minutes(list: string): number {
		const value = this.#settings.lists?.[list]?.minutes;
		return typeof value == "number" && Number.isFinite(value) && value > 0 ? value : 0;
	}

	setMinutes(list: string, minutes: number): void {
		this.#change({ lists: { ...this.#settings.lists, [list]: { minutes: Math.max(0, Number(minutes) || 0) } } });
	}

	get dot(): DotStyle {
		return readDot(this.#settings.dot) ?? DEFAULT_DOT;
	}

	set dot(dot: DotStyle) {
		this.#change({ dot: readDot(dot) });
	}

	#change(values: PluginSettings): void {
		this.#settings = { ...this.#settings, ...values };
		this.#save(this.#settings);
	}
}
