import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout } from "node:timers/promises";

export async function readJson(path: string): Promise<unknown> {
	try {
		return JSON.parse(await readFile(path, "utf8"));
	} catch {
		return undefined;
	}
}

/** Replaces a file in one step, so that it is never half written. */
export async function writeFileSafely(path: string, contents: string | Uint8Array): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	const temporary = `${path}.${process.pid}.tmp`;
	await writeFile(temporary, contents);
	for (let attempt = 1; ; attempt++) {
		try {
			return await rename(temporary, path);
		} catch (error) {
			// On Windows, a virus scanner can hold on to a new file for a moment.
			if (attempt == 5 || !["EPERM", "EACCES", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
			await setTimeout(attempt * 50);
		}
	}
}
