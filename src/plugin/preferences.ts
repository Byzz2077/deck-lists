import { DEFAULT_DOT, type DotStyle, type ListSettings, type PluginSettings, readDot, readLimit } from "../shared/settings.ts";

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
		this.#changeList(list, { minutes: Math.max(0, Number(minutes) || 0) });
	}

	/** After how many minutes the script of a list is stopped. */
	limit(list: string): number {
		return readLimit(this.#settings.lists?.[list]?.limit);
	}

	setLimit(list: string, limit: number): void {
		this.#changeList(list, { limit: readLimit(limit) });
	}

	get dot(): DotStyle {
		return readDot(this.#settings.dot) ?? DEFAULT_DOT;
	}

	set dot(dot: DotStyle) {
		this.#change({ dot: readDot(dot) });
	}

	#changeList(list: string, values: ListSettings): void {
		const { lists } = this.#settings;
		this.#change({ lists: { ...lists, [list]: { ...lists?.[list], ...values } } });
	}

	#change(values: PluginSettings): void {
		this.#settings = { ...this.#settings, ...values };
		this.#save(this.#settings);
	}
}
