/** Finds the lists, runs their scripts and remembers what they said. */

import { existsSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { type Entry, FormatError, type List, parseOutput } from "../shared/format.ts";
import { readJson, writeFileSafely } from "./files.ts";
import { runScript } from "./runner.ts";
import { findPython } from "./system.ts";

export const SCRIPT = "deck.py";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Being told about a press is quick, as nothing is checked then. */
const PRESS_LIMIT = 2 * MINUTE;

interface Problem {
	/** Fits on a button. */
	short: string;
	message: string;
	log?: string;
	/** It is not worth trying again right away. */
	lasting?: boolean;
}

/** What is still known after a restart. */
interface Memory {
	title?: string;
	image?: string;
	notifyPress?: boolean;
	entries?: Entry[];
	/** When the last check has ended, or has started if it is still running. */
	checked: number;
	/** Failed checks in a row, not counting a first one that is tried again right away. */
	failures: number;
	/** The first check failed, and nobody was told, as the next one may already work. */
	retrying: boolean;
	problem?: Problem;
}

export interface ListState extends Memory {
	name: string;
	/** Whether there is a script. */
	ready: boolean;
	running: boolean;
}

interface Internal extends ListState {
	/** Whether the script does anything, which can also be something else than a check. */
	busy: boolean;
	/** Entries that the script still has to be told about. */
	presses: string[];
	/** Someone wants an update, which has to wait until the script is not busy anymore. */
	updateWaiting: boolean;
	finished: number;
}

export interface Options {
	folder: string;
	/** Where the memory is kept. */
	memory: string;
	/** How often a list is checked, or 0 if that is only done by hand. */
	minutes: (list: string) => number;
	/** After how many minutes a check is stopped. */
	limit: (list: string) => number;
	changed: () => void;
	now?: () => number;
	cooldown?: number;
	/** Used in tests to run something else than Python. */
	command?: (folder: string) => string;
}

const isEntry = (value: unknown): value is Entry =>
	typeof value == "object" && value != null && typeof (value as Entry).id == "string" && typeof (value as Entry).title == "string";

export class Lists {
	#lists = new Map<string, Internal>();
	#options: Required<Options>;
	#saving: Promise<void> = Promise.resolve();

	constructor(options: Options) {
		this.#options = { now: Date.now, cooldown: 10_000, command: findPython, ...options };
	}

	get folder(): string {
		return this.#options.folder;
	}

	all(): ListState[] {
		return [...this.#lists.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
	}

	get(name: string | undefined): ListState | undefined {
		return name ? this.#lists.get(name) : undefined;
	}

	#create(name: string, memory: Partial<Memory> = {}): Internal {
		const list: Internal = {
			checked: 0,
			failures: 0,
			retrying: false,
			...memory,
			name,
			ready: false,
			running: false,
			busy: false,
			presses: [],
			updateWaiting: false,
			finished: 0,
		};
		this.#lists.set(name, list);
		return list;
	}

	async load(): Promise<void> {
		const saved = await readJson(this.#options.memory);
		if (typeof saved == "object" && saved != null) {
			for (const [name, value] of Object.entries(saved as Record<string, Partial<Memory>>)) {
				if (typeof value != "object" || value == null) continue;
				const entries = Array.isArray(value.entries) ? value.entries.filter(isEntry) : undefined;
				this.#create(name, {
					...value,
					entries,
					checked: Number(value.checked) || 0,
					failures: Number(value.failures) || 0,
					retrying: value.retrying === true,
				});
			}
		}
		await this.scan();
	}

	#save(): void {
		const memory: Record<string, Memory> = {};
		for (const { name, title, image, notifyPress, entries, checked, failures, retrying, problem } of this.#lists.values()) {
			memory[name] = { title, image, notifyPress, entries, checked, failures, retrying, problem };
		}
		// One after the other, as they all write the same file.
		this.#saving = this.#saving
			.then(() => writeFileSafely(this.#options.memory, JSON.stringify(memory, null, "\t")))
			.catch((error) => console.error("Could not save the lists:", error));
	}

	/** Waits until everything is on the disk. */
	saved(): Promise<void> {
		return this.#saving;
	}

	/** Looks for new and removed folders. Returns whether something has changed. */
	async scan(): Promise<boolean> {
		let names: string[] = [];
		try {
			names = (await readdir(this.#options.folder, { withFileTypes: true }))
				// Links are followed, so that a project can also be somewhere else.
				.filter((file) => file.isDirectory() || (file.isSymbolicLink() && isFolder(join(this.#options.folder, file.name))))
				.map(({ name }) => name)
				.filter((name) => !/^[._]/.test(name));
		} catch {
			// The folder does not exist yet.
		}
		let changed = false;
		for (const name of names) {
			if (!this.#lists.has(name)) {
				this.#create(name);
				changed = true;
			}
		}
		for (const list of this.#lists.values()) {
			const ready = names.includes(list.name) && existsSync(join(this.#options.folder, list.name, SCRIPT));
			if (ready != list.ready) changed = true;
			list.ready = ready;
			// A folder that has never been a list does not need to be remembered.
			if (!names.includes(list.name) && !list.entries && !list.busy) {
				this.#lists.delete(list.name);
				changed = true;
			}
		}
		return changed;
	}

	/** What is wrong with a list right now. */
	problem(list: ListState): Problem | undefined {
		if (!list.ready && list.entries) {
			return { short: "Missing", message: `There is no ${SCRIPT} in ${join(this.#options.folder, list.name)}` };
		}
		return list.problem;
	}

	/** When a list is due, or undefined if it is only updated by hand. */
	next(list: ListState): number | undefined {
		const interval = this.#options.minutes(list.name) * MINUTE;
		if (!(interval > 0)) return undefined;
		// The clock was set back. Waiting for it could take years.
		if (list.checked > this.#options.now() + MINUTE) return 0;
		if (list.retrying) return list.checked + Math.min(MINUTE, interval);
		if (!list.failures) return list.checked + interval;
		return list.checked + Math.max(interval, Math.min(HOUR, interval * 2 ** Math.min(list.failures - 1, 20)));
	}

	/** Runs every list that is due. */
	tick(): void {
		const now = this.#options.now();
		for (const list of this.#lists.values()) {
			const next = this.next(list);
			if (list.ready && !list.busy && next != undefined && next <= now) void this.#occupy(list, () => this.#check(list, false));
		}
	}

	/** Runs a list right away. Does nothing if it is running, or has only just finished. */
	async update(name: string): Promise<boolean> {
		await this.scan();
		const list = this.#lists.get(name);
		if (!list?.ready || list.running || this.#options.now() - list.finished < this.#options.cooldown) return false;
		if (list.busy) {
			// It is only being told about a press, which does not check anything.
			list.updateWaiting = true;
			return true;
		}
		await this.#occupy(list, () => this.#check(list, true));
		return true;
	}

	/** Runs every list that was allowed to run before, by hand or by a timer. */
	async updateAll(): Promise<boolean> {
		const allowed = this.all().filter((list) => list.checked > 0 || this.#options.minutes(list.name) > 0);
		return (await Promise.all(allowed.map(({ name }) => this.update(name)))).some(Boolean);
	}

	/** Tells the script that an entry was pressed, once it is not running anymore. Returns whether that worked. */
	async press(name: string, id: string): Promise<boolean> {
		const list = this.#lists.get(name);
		if (!list?.ready || !list.notifyPress) return true;
		if (list.busy) {
			if (!list.presses.includes(id)) list.presses.push(id);
			return true;
		}
		return this.#occupy(list, () => this.#tell(list, id));
	}

	/** Does something with a script, and then everything that had to wait for it. A script never runs twice at once. */
	async #occupy<T>(list: Internal, work: () => Promise<T>): Promise<T> {
		list.busy = true;
		try {
			const result = await work();
			while (list.presses.length || list.updateWaiting) {
				const id = list.presses.shift();
				if (id != undefined) await this.#tell(list, id);
				else {
					list.updateWaiting = false;
					await this.#check(list, true);
				}
			}
			return result;
		} finally {
			list.busy = false;
		}
	}

	async #run(list: Internal, args: string[], timeout: number): Promise<{ list: List; log: string } | Problem> {
		const folder = join(this.#options.folder, list.name);
		const result = await runScript(this.#options.command(folder), [SCRIPT, ...args], folder, timeout);
		const log = result.log.slice(-4000) || undefined;
		if (result.startError) {
			return { short: "No Python", message: `Python could not be started: ${result.startError}`, log };
		}
		if (result.timedOut) {
			return {
				short: "Too slow",
				message: `It was stopped, as it took longer than ${timeout == MINUTE ? "a minute" : `${timeout / MINUTE} minutes`}`,
				log,
				lasting: true,
			};
		}
		try {
			// A script that reports its list has done its job, whatever its exit code is.
			return { list: parseOutput(result.output), log: result.log };
		} catch (error) {
			if (!(error instanceof FormatError)) throw error;
			if (result.code !== 0) {
				const reason = result.log.trim().split("\n").at(-1)?.trim();
				return { short: "Crashed", message: reason || `The script ended with code ${result.code ?? "unknown"}`, log };
			}
			return { short: "Bad list", message: error.message, log };
		}
	}

	#apply(list: Internal, { title, image, notifyPress, items }: List): void {
		list.title = title;
		list.image = image;
		list.notifyPress = notifyPress;
		if (items) list.entries = items;
	}

	async #check(list: Internal, byHand: boolean): Promise<void> {
		list.running = true;
		list.checked = this.#options.now();
		this.#options.changed();

		const result = await this.#run(list, [], this.#options.limit(list.name) * MINUTE);
		let problem: Problem | undefined;
		if ("list" in result) {
			this.#apply(list, result.list);
			if (result.list.error) problem = { short: result.list.error, message: result.list.error, log: result.log.slice(-4000) || undefined };
		} else {
			problem = result;
		}

		if (problem) {
			// Most problems are gone a minute later, so the first one is not worth a warning, unless someone is waiting for the result.
			if (!byHand && !problem.lasting && !list.failures && !list.retrying) {
				list.retrying = true;
				list.problem = undefined;
			} else {
				list.retrying = false;
				list.failures++;
				list.problem = problem;
			}
		} else {
			list.retrying = false;
			list.problem = undefined;
			// If not a single entry could be checked, a website may be blocking the script, and asking more often makes it worse.
			const { items } = (result as { list: List }).list;
			list.failures = items?.length && items.every(({ error }) => error) ? list.failures + 1 : 0;
		}
		list.running = false;
		list.finished = this.#options.now();
		// The next check is counted from here, so that a slow script still pauses between two checks.
		list.checked = list.finished;
		this.#save();
		this.#options.changed();
	}

	async #tell(list: Internal, id: string): Promise<boolean> {
		const result = await this.#run(list, ["--pressed", id], PRESS_LIMIT);
		if (!("list" in result)) {
			console.error(`The script of "${list.name}" could not be told about "${id}": ${result.message}\n${result.log ?? ""}`);
			return false;
		}
		this.#apply(list, result.list);
		this.#save();
		this.#options.changed();
		return true;
	}
}

function isFolder(path: string): boolean {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}
