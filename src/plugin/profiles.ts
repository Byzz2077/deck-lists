/** Reads the profiles that OpenDeck has saved: their pages, what these are called and the buttons on them. */

import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import type { PageName } from "../shared/settings.ts";
import { type Button, collator, parseContext, SHOW } from "./buttons.ts";

export interface Page extends PageName {
	/** The ones that show a list. */
	buttons: Button[];
}

interface PageSet {
	name: string;
	folder: string;
	pages: string[];
}

/** What is saved for a device. Versions of OpenDeck that have no names or sets leave them out. */
interface DeviceConfig {
	sets: PageSet[];
	names: Record<string, string>;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value == "object" && value != null;

function splitName(name: string): { folder: string; name: string } {
	const slash = name.indexOf("/");
	return slash < 0 ? { folder: "", name } : { folder: name.slice(0, slash), name: name.slice(slash + 1) };
}

/** What OpenDeck calls a page that has no name, such as "Forum 2" for "Work/forum_2". */
function readable(id: string): string {
	const name = splitName(id).name.replaceAll("_", " ").trim();
	return name.charAt(0).toUpperCase() + name.slice(1);
}

/** The title of a page that was saved before pages had names. It is empty if it only says which page of its profile it is. */
function titleFromId(id: string, profile: string): string {
	const title = readable(id);
	const withoutNumber = title.replace(/\s*\d+$/, "");
	const isProfile = (text: string) => text.toLowerCase() == profile.toLowerCase();
	const isNumbered =
		withoutNumber != title && [withoutNumber, withoutNumber.replace(/\s*(page|seite)$/i, "")].some((text) => !text || isProfile(text));
	return isNumbered || isProfile(title) ? "" : title;
}

export function parseConfig(value: unknown): DeviceConfig {
	const { page_sets: sets, names } = isObject(value) ? value : {};
	const config: DeviceConfig = { sets: [], names: {} };
	for (const [id, name] of Object.entries(isObject(names) ? names : {})) if (typeof name == "string") config.names[id] = name;
	for (const set of Array.isArray(sets) ? sets : []) {
		if (!isObject(set) || typeof set.name != "string" || !Array.isArray(set.pages)) continue;
		const pages = set.pages.filter((id) => typeof id == "string");
		if (!pages.length) continue;
		config.sets.push({ name: set.name, folder: typeof set.folder == "string" ? set.folder : splitName(pages[0]!).folder, pages });
	}
	return config;
}

/** Puts pages in the order that they have in OpenDeck, and gives them the names that they have there. */
export function arrangePages(ids: string[], { sets, names }: DeviceConfig): PageName[] {
	const left = new Set(ids);
	const profiles: { folder: string; name: string; pages: { id: string; title: string }[] }[] = [];
	for (const { folder, name, pages } of sets) {
		// Files can be deleted at any time, and a page only belongs to one profile.
		const present = pages.filter((id) => left.delete(id));
		if (present.length) profiles.push({ folder, name, pages: present.map((id) => ({ id, title: names[id] ?? titleFromId(id, name) })) });
	}
	for (const id of left) {
		const { folder, name } = names[id] ? splitName(names[id]) : { folder: splitName(id).folder, name: readable(id) };
		profiles.push({ folder, name, pages: [{ id, title: "" }] });
	}

	const isDefault = ({ pages }: (typeof profiles)[number]) => pages.some(({ id }) => id == "Default");
	profiles.sort(
		(a, b) => collator.compare(a.folder, b.folder) || Number(isDefault(b)) - Number(isDefault(a)) || collator.compare(a.name, b.name),
	);
	return profiles.flatMap(({ folder, name, pages }) => {
		const profile = folder ? `${folder}/${name}` : name;
		// The first page stands for the whole profile.
		return pages.map(({ id, title }, index) => ({
			id,
			name: index == 0 ? profile : title ? `${profile}, ${title}` : `${profile} ${index + 1}`,
		}));
	});
}

/** The IDs of all pages in a folder. While OpenDeck saves a page, there can be a moment in which only its copies exist. */
async function pageIds(folder: string): Promise<string[]> {
	const ids = new Set<string>();
	const add = async (prefix: string) => {
		for (const file of await readdir(join(folder, prefix), { withFileTypes: true })) {
			// These are only used by OpenDeck itself, such as for drafts.
			if (!prefix && file.name.startsWith("~")) continue;
			const page = /^(.+)\.json(\.bak|\.temp)?$/.exec(file.name)?.[1];
			if (file.isDirectory()) {
				// Folders of pages are only one level deep.
				if (!prefix) await add(`${file.name}/`);
			} else if (page) ids.add(prefix + page);
		}
	};
	await add("");
	return [...ids];
}

function parseButtons(page: unknown, device: string, id: string): Button[] {
	const keys = isObject(page) && Array.isArray(page.keys) ? page.keys : [];
	return keys.flatMap((key) => {
		const button = key?.action?.uuid == SHOW ? parseContext(`${device}.${id}.${key.context}`) : undefined;
		return button ? [{ ...button, action: SHOW, settings: key.settings ?? {} }] : [];
	});
}

/** A file that is only read again once it has changed. If that fails, it is just being written, and the previous contents stay. */
class WatchedFile<T> {
	value: T;
	#path: string;
	#parse: (json: unknown) => T;
	#version = "";

	constructor(path: string, empty: T, parse: (json: unknown) => T) {
		this.#path = path;
		this.value = empty;
		this.#parse = parse;
	}

	/** Returns whether the file has changed. */
	async read(): Promise<boolean> {
		try {
			const { mtimeMs, size } = await stat(this.#path);
			const version = `${mtimeMs}-${size}`;
			if (version == this.#version) return false;
			this.value = this.#parse(JSON.parse(await readFile(this.#path, "utf8")));
			this.#version = version;
			return true;
		} catch {
			return false;
		}
	}
}

interface Device {
	config: WatchedFile<DeviceConfig>;
	files: Map<string, WatchedFile<Button[]>>;
	pages: Page[];
}

/** A plugin is only told about the buttons of the page that is shown, and not at all when pages are renamed or sorted. */
export class Profiles {
	#folder: string;
	#devices = new Map<string, Device>();
	#reading: Promise<unknown> = Promise.resolve();

	constructor(folder: string) {
		this.#folder = folder;
	}

	/** The pages of a device, in the order that they have in OpenDeck. */
	pages(device: string): readonly Page[] {
		return this.#devices.get(device)?.pages ?? [];
	}

	isKnown(device: string): boolean {
		return this.#devices.has(device);
	}

	/** Finds a page by its ID, or by its name, as settings can also be written by hand. */
	find(device: string, page: string): Page | undefined {
		const pages = this.pages(device);
		return pages.find(({ id }) => id == page) ?? pages.find(({ name }) => name == page);
	}

	/** Reads what has changed on a device. Returns whether there was anything. */
	read(device: string): Promise<boolean> {
		// One after the other, so that an older state never replaces a newer one.
		const result = this.#reading.then(() => this.#read(device));
		this.#reading = result.catch(() => {});
		return result;
	}

	/** The same for every device that was read before. */
	async readAll(): Promise<boolean> {
		return (await Promise.all([...this.#devices.keys()].map((device) => this.read(device)))).some(Boolean);
	}

	async #read(device: string): Promise<boolean> {
		const folder = join(this.#folder, device);
		let ids: string[];
		try {
			ids = await pageIds(folder);
		} catch {
			return false;
		}
		const known = this.#devices.get(device) ?? {
			config: new WatchedFile(`${folder}.json`, parseConfig(undefined), parseConfig),
			files: new Map<string, WatchedFile<Button[]>>(),
			pages: [],
		};
		const files = new Map(
			ids.map((id) => [
				id,
				known.files.get(id) ?? new WatchedFile<Button[]>(join(folder, `${id}.json`), [], (page) => parseButtons(page, device, id)),
			]),
		);
		const changes = await Promise.all([known.config, ...files.values()].map((file) => file.read()));
		if (!changes.some(Boolean) && files.size == known.files.size && ids.every((id) => known.files.has(id))) return false;

		const pages = arrangePages(ids, known.config.value).map((page) => ({ ...page, buttons: files.get(page.id)!.value }));
		this.#devices.set(device, { config: known.config, files, pages });
		return true;
	}
}
