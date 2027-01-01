/** Finds out which buttons there are on all pages, and which entry each automatic one shows. */

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Entry } from "../shared/format.ts";
import type { ButtonSettings } from "../shared/settings.ts";

export const SHOW = "com.byzz2077.deck-lists.show";
export const UPDATE = "com.byzz2077.deck-lists.update";

export interface Button {
	context: string;
	device: string;
	page: string;
	controller: string;
	position: number;
	action: string;
	settings: ButtonSettings;
}

/** Splits a context such as "sd-1.Folder/Page.Keypad.3.0". */
export function parseContext(context: string): Pick<Button, "context" | "device" | "page" | "controller" | "position"> | undefined {
	const parts = context.split(".");
	if (parts.length < 5) return undefined;
	const position = Number(parts.at(-2));
	if (!Number.isInteger(position)) return undefined;
	return { context, device: parts[0]!, page: parts.slice(1, -3).join("."), controller: parts.at(-3)!, position };
}

const collator = new Intl.Collator("en", { numeric: true });

/** Pages that the user has connected in OpenDeck, in their order. */
export type PageSets = string[][];

/** Left to right, top to bottom, then the next page. Pages that are not connected are in the order of their names. */
export function readingOrder(a: Button, b: Button, sets: PageSets): number {
	// A set is where its first page would be.
	const place = (page: string) => {
		const set = sets.find((pages) => pages.includes(page));
		return { name: set?.[0] ?? page, index: set?.indexOf(page) ?? 0 };
	};
	const [first, second] = [place(a.page), place(b.page)];
	return (
		collator.compare(first.name, second.name) ||
		first.index - second.index ||
		collator.compare(a.page, b.page) ||
		collator.compare(a.controller, b.controller) ||
		a.position - b.position
	);
}

/** While a draft of the OpenDeck assistant is tried, its pages stand in for the real ones, so neither counts for the other. */
const isDraft = (button: Button) => button.page.startsWith("~");

/** Which entry a button shows. Automatic buttons share the entries that no other button shows by name. */
export function entryFor(button: Button, buttons: Iterable<Button>, entries: Entry[], sets: PageSets = []): Entry | undefined {
	const { list, show, entry } = button.settings;
	if (show == "entry") return entries.find(({ id }) => id == entry);
	if (show == "total") return undefined;

	const others = [...buttons].filter(
		(other) => other.action == SHOW && other.device == button.device && other.settings.list == list && isDraft(other) == isDraft(button),
	);
	const chosen = new Set(others.filter(({ settings }) => settings.show == "entry").map(({ settings }) => settings.entry));
	const automatic = others.filter(({ settings }) => (settings.show ?? "auto") == "auto").sort((a, b) => readingOrder(a, b, sets));
	const index = automatic.findIndex(({ context }) => context == button.context);
	return index < 0 ? undefined : entries.filter(({ id }) => !chosen.has(id))[index];
}

async function filesIn(folder: string, prefix = ""): Promise<string[]> {
	const found: string[] = [];
	for (const file of await readdir(join(folder, prefix), { withFileTypes: true })) {
		const path = prefix ? `${prefix}/${file.name}` : file.name;
		// Folders of pages are only one level deep.
		if (file.isDirectory() && !prefix) found.push(...(await filesIn(folder, path)));
		else if (file.name.endsWith(".json")) found.push(path.slice(0, -5));
	}
	return found;
}

/** Reads the pages that OpenDeck has saved for a device. A plugin is only told about buttons once their page is shown. */
export async function readPages(profiles: string, device: string): Promise<Map<string, Button[]> | undefined> {
	const folder = join(profiles, device);
	let names: string[];
	try {
		names = await filesIn(folder);
	} catch {
		return undefined;
	}
	const pages = new Map<string, Button[]>();
	for (const page of names.sort(collator.compare)) {
		if (page.startsWith("~")) continue;
		try {
			const { keys } = JSON.parse(await readFile(join(folder, `${page}.json`), "utf8"));
			const buttons: Button[] = [];
			for (const key of Array.isArray(keys) ? keys : []) {
				if (key?.action?.uuid != SHOW) continue;
				const button = parseContext(`${device}.${page}.${key.context}`);
				if (button) buttons.push({ ...button, action: SHOW, settings: key.settings ?? {} });
			}
			pages.set(page, buttons);
		} catch {
			// It may just be written, and is read again the next time.
		}
	}
	return pages;
}

/** Reads which pages of a device are connected. Versions of OpenDeck that do not save this connect them by their names. */
export async function readPageSets(profiles: string, device: string): Promise<PageSets | undefined> {
	try {
		const { page_sets: sets } = JSON.parse(await readFile(join(profiles, `${device}.json`), "utf8"));
		const pages = (Array.isArray(sets) ? sets : []).map((set) => set?.pages);
		return pages.filter((ids) => Array.isArray(ids) && ids.length && ids.every((id) => typeof id == "string"));
	} catch {
		// It may just be written.
		return undefined;
	}
}
