/** The format in which a script reports its list. It is described in docs/format.md. */

export const FORMAT_VERSION = 1;

export interface Entry {
	id: string;
	title: string;
	/** Shown in the dot, and added up in the total. 0 means that there is nothing new. */
	count?: number;
	/** Shown in the dot instead of the number. */
	text?: string;
	color?: string;
	url?: string;
	image?: string;
	/** Why this entry could not be checked. */
	error?: string;
}

export interface List {
	title?: string;
	image?: string;
	notifyPress: boolean;
	/** Why nothing could be checked. */
	error?: string;
	/** Missing if nothing could be checked, in which case the last known entries stay. */
	items?: Entry[];
}

/** The script printed something that is not a valid list. The message is meant for whoever writes the script. */
export class FormatError extends Error {}

export const COLORS: Readonly<Record<string, string>> = { red: "#ff453a", yellow: "#ffc83d", green: "#3ecf8e", grey: "#8e8b96" };

export function isWebAddress(value: string): boolean {
	try {
		return ["http:", "https:"].includes(new URL(value).protocol);
	} catch {
		return false;
	}
}

type Fields = Record<string, unknown>;

const isObject = (value: unknown): value is Fields => typeof value == "object" && value != null && !Array.isArray(value);

function string(fields: Fields, name: string, where: string): string | undefined {
	const value = fields[name];
	if (value == null) return undefined;
	if (typeof value != "string") throw new FormatError(`"${name}" of ${where} has to be a text`);
	return value.trim() || undefined;
}

function parseEntry(value: unknown, number: number): Entry {
	let where = `entry ${number}`;
	if (!isObject(value)) throw new FormatError(`Entry ${number} is not an object with fields such as "id" and "title"`);

	// Numbers are common as ids, and there is only one way to understand them.
	const id = typeof value.id == "number" ? `${value.id}` : string(value, "id", where);
	if (!id) throw new FormatError(`Entry ${number} has no "id"`);
	where = `"${id}"`;
	const title = string(value, "title", where);
	if (!title) throw new FormatError(`The entry ${where} has no "title"`);

	const entry: Entry = { id, title };
	if (value.count != null) {
		if (typeof value.count != "number" || !Number.isInteger(value.count) || value.count < 0) {
			throw new FormatError(`"count" of ${where} has to be a whole number that is not negative`);
		}
		entry.count = value.count;
	}

	const text = typeof value.text == "number" ? `${value.text}` : string(value, "text", where);
	if (text) entry.text = text;

	const color = string(value, "color", where)?.toLowerCase();
	if (color) {
		if (!Object.hasOwn(COLORS, color) && !/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(color)) {
			throw new FormatError(`"color" of ${where} has to be ${Object.keys(COLORS).join(", ")} or a code such as #7fe0b8`);
		}
		entry.color = color;
	}

	const url = string(value, "url", where);
	if (url) {
		if (!isWebAddress(url)) throw new FormatError(`"url" of ${where} has to start with http:// or https://`);
		entry.url = url;
	}

	const image = string(value, "image", where);
	if (image) entry.image = image;
	const error = string(value, "error", where);
	if (error) entry.error = error;
	return entry;
}

function parseList(value: unknown): List {
	if (!isObject(value)) throw new FormatError('The list has to be an object with "items" in it');
	if (typeof value.version == "number" && value.version > FORMAT_VERSION) {
		throw new FormatError(`The list uses version ${value.version} of the format, which needs a newer version of this plugin`);
	}

	const list: List = { notifyPress: value.notify_press === true };
	const title = string(value, "title", "the list");
	if (title) list.title = title;
	const image = string(value, "image", "the list");
	if (image) list.image = image;
	const error = string(value, "error", "the list");
	if (error) list.error = error;

	if (value.items == null) {
		if (!error) throw new FormatError('The list has no "items"');
		return list;
	}
	if (!Array.isArray(value.items)) throw new FormatError('"items" has to be a list');
	list.items = value.items.map((item, index) => parseEntry(item, index + 1));
	const ids = new Set<string>();
	for (const { id } of list.items) {
		if (ids.has(id)) throw new FormatError(`The id "${id}" appears twice`);
		ids.add(id);
	}
	return list;
}

/** Reads the list from what a script has printed. It is the last line, so anything before it can be used for messages. */
export function parseOutput(output: string): List {
	const text = output.replace(/^\uFEFF/, "").trim();
	if (!text) throw new FormatError("The script did not print anything");
	const lastLine = text.slice(text.lastIndexOf("\n") + 1).trim();
	// A list that is spread over several lines is easy to understand as well, as long as nothing else was printed.
	for (const candidate of [lastLine, text]) {
		let value: unknown;
		try {
			value = JSON.parse(candidate);
		} catch {
			continue;
		}
		return parseList(value);
	}
	throw new FormatError(`The last line that the script printed is not a list: ${lastLine.slice(0, 200)}`);
}
