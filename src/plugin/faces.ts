/** Decides what a button shows. */

import { join } from "node:path";

import { type Face, tileHue } from "../shared/draw.ts";
import type { Entry } from "../shared/format.ts";
import type { ButtonSettings, DotStyle } from "../shared/settings.ts";
import type { Lists, ListState } from "./lists.ts";
import type { Picture, Pictures } from "./pictures.ts";

/** The name of a folder as a title, such as "Media server" for "media_server". */
export function listTitle(list: Pick<ListState, "name" | "title">): string {
	if (list.title) return list.title;
	const name = list.name.replace(/[_-]+/g, " ").trim() || list.name;
	return name[0]!.toUpperCase() + name.slice(1);
}

const SEVERITY = ["grey", "green", "yellow", "red"];

/** All entries of a list together. */
export function total(entries: Entry[]): Pick<Face, "count" | "color" | "faded"> {
	const counts = entries.map(({ count }) => count).filter((count) => count != undefined);
	if (counts.length) {
		const count = counts.reduce((sum, value) => sum + value, 0);
		return { count, faded: count == 0 };
	}
	const worst = Math.max(-1, ...entries.map(({ color }) => SEVERITY.indexOf(color ?? "")));
	return worst < 0 ? {} : { color: SEVERITY[worst] };
}

export interface Shown {
	face: Face;
	/** Why the picture that was chosen is not shown. */
	pictureProblem?: string;
}

interface Sources {
	lists: Lists;
	pictures: Pictures;
	dot: DotStyle;
}

/** Takes the first picture that can be loaded, and reports the first one that cannot. */
async function choosePicture(
	{ lists, pictures }: Sources,
	settings: ButtonSettings,
	list: ListState,
	image: string | undefined,
	name: string,
): Promise<{ picture?: string; problem?: string }> {
	const folder = join(lists.folder, list.name);
	let problem: string | undefined;
	const attempts: (() => Promise<Picture | undefined>)[] = [];
	if (settings.picture) attempts.push(() => pictures.chosen(settings.picture!, folder));
	if (image) attempts.push(() => pictures.fromScript(image, folder));
	attempts.push(() => pictures.named(name, folder));
	for (const attempt of attempts) {
		const picture = await attempt();
		if (!picture) continue;
		if ("data" in picture) return { picture: picture.data, problem };
		problem ??= picture.problem;
	}
	return { problem };
}

export async function updateFace({ lists, dot }: Sources, settings: ButtonSettings): Promise<Shown> {
	const list = lists.get(settings.list);
	const title = list ? listTitle(list) : settings.list ? listTitle({ name: settings.list }) : "All lists";
	const face: Face = { title, symbol: "update", dot };
	const running = list ? list.running : !settings.list && lists.all().some((other) => other.running);
	if (running) return { face: { ...face, faded: true, note: "Updating…" } };
	const problem = list && lists.problem(list);
	if (problem) face.warning = problem.short;
	else if (settings.list && !list) face.warning = "Missing";
	return { face };
}

export async function showFace(sources: Sources, settings: ButtonSettings, entry: Entry | undefined): Promise<Shown> {
	const { lists } = sources;
	const dot = settings.dot ?? sources.dot;
	if (!settings.list) return { face: { title: "Choose a list", symbol: "list", dot } };

	const list = lists.get(settings.list);
	if (!list)
		return {
			face: { title: settings.entryTitle ?? listTitle({ name: settings.list }), hue: tileHue(settings.list), warning: "Missing", dot },
		};
	const problem = lists.problem(list);

	if (settings.show == "total" || !list.entries) {
		const { picture, problem: pictureProblem } = await choosePicture(sources, settings, list, list.image, list.name);
		const face: Face = { title: listTitle(list), hue: tileHue(list.name), picture, dot, ...(list.entries && total(list.entries)) };
		if (problem) face.warning = problem.short;
		else if (list.running && !list.entries) face.note = "Updating…";
		else if (!list.entries) face.note = list.ready ? "Press to start" : "No script yet";
		else {
			const failed = list.entries.filter(({ error }) => error);
			if (failed.length) face.warning = failed.length == 1 ? failed[0]!.error : `${failed.length} failed`;
		}
		return { face, pictureProblem };
	}

	if (!entry) {
		if (settings.show == "entry") {
			return {
				face: {
					title: settings.entryTitle ?? settings.entry ?? "",
					hue: tileHue(settings.entry ?? ""),
					faded: true,
					note: "Not in list",
					dot,
				},
			};
		}
		// An automatic button that has nothing to show yet.
		return { face: { title: "", dot } };
	}

	const { picture, problem: pictureProblem } = await choosePicture(sources, settings, list, entry.image, entry.id);
	const { title, id, count, text, color, error } = entry;
	const hue = tileHue(
		id,
		list.entries.map((other) => other.id),
	);
	return {
		face: { title, hue, picture, count, text, color, faded: count == 0 && !text, warning: error ?? problem?.short, dot },
		pictureProblem,
	};
}
