/** Loads pictures from files and from the web. */

import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";

import { isWebAddress } from "../shared/format.ts";
import { writeFileSafely } from "./files.ts";

const MAX_BYTES = 3 * 1024 * 1024;
const RETRY = 60 * 60_000;
const EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "svg"];

export type Picture = { data: string } | { problem: string };

/** The kind of a picture by its content, as names and servers are often wrong about it. */
export function pictureType(bytes: Uint8Array): string | undefined {
	const start = Buffer.from(bytes.subarray(0, 512)).toString("latin1");
	if (start.startsWith("\x89PNG")) return "image/png";
	if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
	if (start.startsWith("GIF8")) return "image/gif";
	if (start.startsWith("RIFF") && start.slice(8, 12) == "WEBP") return "image/webp";
	if (/^\s*(\xef\xbb\xbf)?\s*(<\?xml[^]*?\?>\s*)?(<!--[^]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(start)) return "image/svg+xml";
	return undefined;
}

function toPicture(bytes: Uint8Array): Picture {
	if (bytes.length > MAX_BYTES) return { problem: "The picture is larger than 3 MB" };
	const type = pictureType(bytes);
	if (!type) return { problem: "This is not a picture (PNG, JPEG, WebP, GIF or SVG)" };
	return { data: `data:${type};base64,${Buffer.from(bytes).toString("base64")}` };
}

export class Pictures {
	#cache = new Map<string, { version: string; picture: Picture }>();
	#downloads = new Map<string, Promise<Picture>>();
	#failed = new Map<string, { until: number; picture: Picture }>();
	#folder: string;

	constructor(folder: string) {
		this.#folder = folder;
	}

	/** A picture that the user has chosen for a button, which can be anywhere. */
	async chosen(source: string, folder: string): Promise<Picture> {
		if (source.startsWith("data:image/")) return { data: source };
		if (isWebAddress(source)) return this.#download(source);
		// Windows adds quotes when a path is copied.
		return this.#read(resolve(folder, source.trim().replace(/^"(.*)"$/, "$1")));
	}

	/** A picture that a script has named. Its list can contain data from websites, so files have to be in its own folder. */
	async fromScript(source: string, folder: string): Promise<Picture> {
		if (isWebAddress(source)) return this.#download(source);
		const path = resolve(folder, source);
		try {
			const inside = relative(await realpath(folder), await realpath(path));
			if (inside.startsWith("..") || isAbsolute(inside)) return { problem: `"${source}" is not in the folder of the script` };
		} catch {
			return { problem: `There is no file "${source}" in the folder of the script` };
		}
		return this.#read(path);
	}

	/** A file in the "icons" folder that has the name of the entry. */
	async named(id: string, folder: string): Promise<Picture | undefined> {
		if (!/^[\p{L}\p{N}_ -][\p{L}\p{N}_ .-]*$/u.test(id)) return undefined;
		for (const extension of EXTENSIONS) {
			const path = join(folder, "icons", `${id}.${extension}`);
			try {
				await stat(path);
			} catch {
				continue;
			}
			return this.#read(path);
		}
		return undefined;
	}

	async #read(path: string): Promise<Picture> {
		try {
			const { mtimeMs, size } = await stat(path);
			const version = `${mtimeMs}-${size}`;
			const known = this.#cache.get(path);
			if (known?.version == version) return known.picture;
			const picture: Picture = size > MAX_BYTES ? { problem: "The picture is larger than 3 MB" } : toPicture(await readFile(path));
			this.#cache.set(path, { version, picture });
			return picture;
		} catch {
			return { problem: `There is no file ${path}` };
		}
	}

	/** Each address is only downloaded once, and kept. */
	#download(url: string): Promise<Picture> {
		const known = this.#cache.get(url);
		if (known) return Promise.resolve(known.picture);
		const failed = this.#failed.get(url);
		if (failed && failed.until > Date.now()) return Promise.resolve(failed.picture);

		let download = this.#downloads.get(url);
		if (!download) {
			download = this.#fetch(url).then((picture) => {
				this.#downloads.delete(url);
				if ("data" in picture) this.#cache.set(url, { version: "", picture });
				else this.#failed.set(url, { until: Date.now() + RETRY, picture });
				return picture;
			});
			this.#downloads.set(url, download);
		}
		return download;
	}

	/** Tries again to load pictures that could not be loaded. */
	forgetFailures(): void {
		this.#failed.clear();
	}

	async #fetch(url: string): Promise<Picture> {
		const file = join(this.#folder, createHash("sha256").update(url).digest("hex"));
		try {
			const picture = toPicture(await readFile(file));
			if ("data" in picture) return picture;
		} catch {
			// It was not downloaded yet.
		}
		try {
			const response = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { Accept: "image/*" } });
			if (!response.ok || !response.body) {
				await response.body?.cancel();
				return { problem: `The website did not hand out the picture (error ${response.status})` };
			}
			const chunks: Uint8Array[] = [];
			let size = 0;
			for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
				size += chunk.length;
				if (size > MAX_BYTES) return { problem: "The picture is larger than 3 MB" };
				chunks.push(chunk);
			}
			const bytes = Buffer.concat(chunks);
			const picture = toPicture(bytes);
			if ("data" in picture) await writeFileSafely(file, bytes).catch((error) => console.error("Could not keep a picture:", error));
			return "data" in picture ? picture : { problem: `${picture.problem}: the website sent something else` };
		} catch (error) {
			const { name } = error as Error;
			return { problem: name == "TimeoutError" ? "The website took too long to answer" : "The website could not be reached" };
		}
	}
}
