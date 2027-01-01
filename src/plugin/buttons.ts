/** Which entry each button shows. Automatic buttons share a list, also across pages. */

import type { Entry } from "../shared/format.ts";
import type { ButtonSettings } from "../shared/settings.ts";

export const SHOW = "com.byzz2077.deck-lists.show";
export const UPDATE = "com.byzz2077.deck-lists.update";

export interface Button {
	context: string;
	device: string;
	/** ID of the page, which stays the same when the page is renamed. */
	page: string;
	controller: string;
	position: number;
	action: string;
	settings: ButtonSettings;
}

/** Splits a context such as "sd-1.Folder/Page.Keypad.3.0". */
export function parseContext(context: string): Omit<Button, "action" | "settings"> | undefined {
	const parts = context.split(".");
	if (parts.length < 5) return undefined;
	const position = Number(parts.at(-2));
	if (!Number.isInteger(position)) return undefined;
	return { context, device: parts[0]!, page: parts.slice(1, -3).join("."), controller: parts.at(-3)!, position };
}

/** Sorts names as people do, so that "Page 10" comes after "Page 2". */
export const collator = new Intl.Collator("en", { numeric: true });

/** Left to right, top to bottom, then the next page. Pages that were not saved yet come last. */
function readingOrder(pages: readonly string[]): (a: Button, b: Button) => number {
	const places = new Map(pages.map((page, index) => [page, index]));
	const place = ({ page }: Button) => places.get(page) ?? pages.length;
	return (a, b) =>
		place(a) - place(b) || collator.compare(a.page, b.page) || collator.compare(a.controller, b.controller) || a.position - b.position;
}

/** While a draft of the OpenDeck assistant is tried, its pages stand in for the real ones, so neither counts for the other. */
const isDraft = (button: Button) => button.page.startsWith("~");

/**
 * Which entry a button shows. Automatic buttons share the entries that no other button shows by name, in the order of their pages,
 * which are given by their IDs.
 */
export function entryFor(button: Button, buttons: Iterable<Button>, entries: Entry[], pages: readonly string[]): Entry | undefined {
	const { list, show, entry } = button.settings;
	if (show == "entry") return entries.find(({ id }) => id == entry);
	if (show == "total") return undefined;

	const others = [...buttons].filter(
		(other) => other.action == SHOW && other.device == button.device && other.settings.list == list && isDraft(other) == isDraft(button),
	);
	const chosen = new Set(others.filter(({ settings }) => settings.show == "entry").map(({ settings }) => settings.entry));
	const automatic = others.filter(({ settings }) => (settings.show ?? "auto") == "auto").sort(readingOrder(pages));
	const index = automatic.findIndex(({ context }) => context == button.context);
	return index < 0 ? undefined : entries.filter(({ id }) => !chosen.has(id))[index];
}
