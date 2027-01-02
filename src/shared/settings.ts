/** What is saved for a button and for the whole plugin, and what the settings page and the plugin tell each other. */

import type { Face } from "./draw.ts";

export interface DotStyle {
	/** Where its centre is, from 0 to 1. */
	x: number;
	y: number;
	/** Its diameter, on a button of 144 by 144. */
	size: number;
	color: string;
	/** Whether it contains the number, or is only a dot. */
	number: boolean;
}

export const DEFAULT_DOT: DotStyle = { x: 0.82, y: 0.18, size: 44, color: "#ff453a", number: true };
export const DOT_SIZE = { min: 20, max: 72 };

export interface ButtonSettings {
	/** Name of the list, which is the name of its folder. "Update" uses "" for all lists. */
	list?: string;
	show?: "auto" | "entry" | "total";
	entry?: string;
	/** Title of the entry when it was chosen, for the case that it is no longer in the list. */
	entryTitle?: string;
	/** ID of the page that a total opens. Without one, it updates the list. OpenDeck changes it if another page takes its place. */
	page?: string;
	/** A path, a web address or a data URL. */
	picture?: string;
	dot?: DotStyle;
}

/** How long a script may run, in minutes. */
export const LIMIT = { min: 1, max: 120, default: 2 };

export interface ListSettings {
	/** How often it is updated, or 0 if that is only done by hand. */
	minutes?: number;
	/** After how many minutes its script is stopped. */
	limit?: number;
}

export interface PluginSettings {
	lists?: { [name: string]: ListSettings };
	dot?: DotStyle;
}

function between(value: unknown, minimum: number, maximum: number, fallback: number): number {
	return typeof value == "number" && Number.isFinite(value) ? Math.min(maximum, Math.max(minimum, value)) : fallback;
}

/** Settings can also be written by hand or by an assistant, so they are never used as they are. */
export function readLimit(value: unknown): number {
	return between(value, LIMIT.min, LIMIT.max, LIMIT.default);
}

export function readDot(value: Partial<DotStyle> | undefined): DotStyle | undefined {
	if (typeof value != "object" || value == null) return undefined;
	return {
		x: between(value.x, 0, 1, DEFAULT_DOT.x),
		y: between(value.y, 0, 1, DEFAULT_DOT.y),
		size: between(value.size, DOT_SIZE.min, DOT_SIZE.max, DEFAULT_DOT.size),
		color: typeof value.color == "string" && /^#[0-9a-f]{6}$/i.test(value.color) ? value.color : DEFAULT_DOT.color,
		number: value.number !== false,
	};
}

export interface ListStatus {
	name: string;
	title: string;
	/** Whether there is a script in its folder. */
	ready: boolean;
	minutes: number;
	limit: number;
	running: boolean;
	entries: { id: string; title: string }[];
	/** When the last check has ended, in milliseconds since 1970. */
	checked: number;
	/** When it is checked next, if it has a timer. */
	next?: number;
	problem?: string;
	/** What the script has written about the problem. */
	log?: string;
}

/** A page of OpenDeck. */
export interface PageName {
	/** Never changes, unlike the name. */
	id: string;
	/** What OpenDeck calls it. */
	name: string;
}

/** Sent to the settings page whenever something changes. */
export interface SettingsState {
	type: "state";
	folder: string;
	lists: ListStatus[];
	dot: DotStyle;
	/** In the order that they have in OpenDeck. */
	pages: PageName[];
	canOpenPages: boolean;
	/** What the button shows right now. */
	face: Face;
	/** Why the chosen picture is not shown. */
	pictureProblem?: string;
}

/** Sent by the settings page. */
export type SettingsMessage =
	| { type: "ready" }
	| { type: "minutes"; list: string; minutes: number }
	| { type: "limit"; list: string; limit: number }
	| { type: "update"; list: string }
	| { type: "dot"; dot: DotStyle }
	| { type: "openFolder" };
