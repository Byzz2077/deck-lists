import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";

import WebSocket from "ws";

import { draw, drawOverlay, type Face, toDataUrl, wrapTitle } from "../shared/draw.ts";
import type { Entry } from "../shared/format.ts";
import {
	type ButtonSettings,
	DEFAULT_DOT,
	type ListStatus,
	type PageMessage,
	type PageState,
	type PluginSettings,
	readDot,
} from "../shared/settings.ts";
import { type Button, entryFor, type PageSets, parseContext, readPages, readPageSets, SHOW, UPDATE } from "./buttons.ts";
import { listTitle, type Shown, showFace, updateFace } from "./faces.ts";
import { Lists } from "./lists.ts";
import { Pictures } from "./pictures.ts";
import { stopAll } from "./runner.ts";
import { dataFolder, inspectSystem, openFolder, openPage } from "./system.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Message = any;

const { values } = parseArgs({
	// They are given with a single dash.
	args: process.argv.slice(2).map((argument) => (/^-(port|pluginUUID|registerEvent|info)$/.test(argument) ? `-${argument}` : argument)),
	options: { port: { type: "string" }, pluginUUID: { type: "string" }, registerEvent: { type: "string" }, info: { type: "string" } },
	strict: false,
});
const uuid = values.pluginUUID as string;

const socket = new WebSocket(`ws://127.0.0.1:${values.port}`);
const send = (message: Message) => {
	if (socket.readyState == WebSocket.OPEN) socket.send(JSON.stringify(message));
};

function exit(): never {
	stopAll();
	process.exit(0);
}
socket.on("close", exit);
socket.on("error", (error) => {
	console.error("Lost the connection to OpenDeck:", error);
	exit();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, exit);
// A mistake in one place should not take all buttons down.
process.on("uncaughtException", (error) => console.error("Unexpected problem:", error));
process.on("unhandledRejection", (error) => console.error("Unexpected problem:", error));

const system = await inspectSystem();
const data = dataFolder();
// The variable is meant for tests, and for scripts that are kept somewhere else.
const folder = process.env.DECK_SCRIPTS || join(system.documents, "Deck Scripts");
// Plugins are in the "plugins" folder of OpenDeck's configuration, next to its "profiles".
const profiles = join(process.cwd(), "..", "..", "profiles");

let settings: PluginSettings = {};
const minutes = (list: string) => {
	const value = settings.lists?.[list]?.minutes;
	return typeof value == "number" && Number.isFinite(value) && value > 0 ? value : 0;
};
const pictures = new Pictures(join(data, "pictures"));
const lists = new Lists({ folder, memory: join(data, "lists.json"), minutes, changed: () => refresh() });

/** Buttons that are shown right now. */
const visible = new Map<string, Button>();
/** Pages as they are saved, by device. */
const saved = new Map<string, Map<string, Button[]>>();
/** Pages that are connected, by device. */
const connected = new Map<string, PageSets>();
/** What each button shows. Pictures are large, so they are only sent again when they change. */
const sent = new Map<string, { image: string; title: string }>();
/** Settings pages that are open. */
const inspectors = new Set<string>();

function buttonsOf(device: string): Button[] {
	const shown = [...visible.values()].filter((button) => button.device == device);
	const pages = new Set(shown.map(({ page }) => page));
	// The saved version of a page that is shown can be older than what is on the deck.
	const others = [...(saved.get(device) ?? [])].filter(([page]) => !pages.has(page)).flatMap(([, buttons]) => buttons);
	return [...shown, ...others];
}

const entryOf = (button: Button): Entry | undefined =>
	entryFor(button, buttonsOf(button.device), lists.get(button.settings.list)?.entries ?? [], connected.get(button.device));

function show(button: Button): Promise<Shown> {
	const sources = { lists, pictures, dot: readDot(settings.dot) ?? DEFAULT_DOT };
	const own = { ...button.settings, dot: readDot(button.settings.dot) };
	return button.action == UPDATE ? updateFace(sources, own) : showFace(sources, own, entryOf(button));
}

function status(): ListStatus[] {
	return lists.all().map((list) => {
		const problem = lists.problem(list);
		return {
			name: list.name,
			title: listTitle(list),
			ready: list.ready,
			minutes: minutes(list.name),
			running: list.running,
			entries: (list.entries ?? []).map(({ id, title }) => ({ id, title })),
			checked: list.checked,
			next: lists.next(list),
			problem: list.retrying ? "It failed once, and is tried again in a minute" : problem?.message,
			log: problem?.log,
		};
	});
}

async function report(context: string): Promise<void> {
	const button = visible.get(context);
	if (!button) return;
	const { face, pictureProblem } = await show(button);
	const state: PageState = {
		type: "state",
		folder,
		lists: status(),
		dot: readDot(settings.dot) ?? DEFAULT_DOT,
		pages: [...(saved.get(button.device)?.keys() ?? [])],
		canOpenPages: system.app != undefined,
		face,
		pictureProblem,
	};
	send({ event: "sendToPropertyInspector", action: button.action, context, payload: state });
}

function paint(context: string, face: Face): void {
	const image = toDataUrl(draw(face));
	const title = wrapTitle(face.title);
	const marks = drawOverlay(face);
	const overlay = marks && toDataUrl(marks);
	const before = sent.get(context);
	// The overlay is also part of the image, so it never changes alone.
	if (before?.image != image) send({ event: "setImage", context, payload: { image, overlay, target: 0 } });
	if (before?.title != title) send({ event: "setTitle", context, payload: { title, target: 0 } });
	sent.set(context, { image, title });
}

let refreshing = false;
let again = false;
/** Draws all buttons that are shown. Many changes at once only lead to one more round. */
async function refresh(): Promise<void> {
	again = true;
	if (refreshing) return;
	refreshing = true;
	while (again) {
		again = false;
		await Promise.all(
			[...visible.values()].map(async (button) => {
				const { face } = await show(button);
				// It may have been replaced while a picture was loaded.
				if (visible.get(button.context) == button) paint(button.context, face);
			}),
		);
		await Promise.all([...inspectors].map(report));
	}
	refreshing = false;
}

const reading = new Map<string, NodeJS.Timeout>();
/** Reads the pages of a device again, once it has settled. OpenDeck saves them when another one is opened. */
function readSoon(device: string, delay = 300): void {
	clearTimeout(reading.get(device));
	reading.set(
		device,
		setTimeout(async () => {
			const pages = await readPages(profiles, device);
			if (pages) saved.set(device, pages);
			connected.set(device, (await readPageSets(profiles, device)) ?? connected.get(device) ?? []);
			void refresh();
		}, delay),
	);
}

/** Every button of a page is told about separately, so wait for all of them before anything is drawn. */
let settling: NodeJS.Timeout | undefined;
function refreshSoon(): void {
	clearTimeout(settling);
	settling = setTimeout(() => void refresh(), 20);
}

async function press(button: Button): Promise<void> {
	const { list: name, page, show: what } = button.settings;
	const alert = () => send({ event: "showAlert", context: button.context });
	if (button.action == UPDATE) {
		await (name ? lists.update(name) : lists.updateAll());
		return;
	}
	const list = lists.get(name);
	if (!list?.ready) return alert();
	if (!list.entries) {
		await lists.update(list.name);
		return;
	}
	if (what == "total") {
		if (page && system.app) {
			await openPage(system.app, button.device, page).catch((error) => {
				console.error("Could not open the page:", error);
				alert();
			});
		} else await lists.update(list.name);
		return;
	}
	const entry = entryOf(button);
	if (!entry) return;
	if (entry.url) send({ event: "openUrl", payload: { url: entry.url } });
	if (!(await lists.press(list.name, entry.id))) alert();
}

async function saveSettings(change: PluginSettings): Promise<void> {
	settings = { ...settings, ...change };
	send({ event: "setGlobalSettings", context: uuid, payload: settings });
	void refresh();
}

async function handlePage(context: string, message: PageMessage): Promise<void> {
	switch (message.type) {
		case "ready":
			inspectors.add(context);
			pictures.forgetFailures();
			await lists.scan();
			await report(context);
			break;
		case "minutes":
			await saveSettings({ lists: { ...settings.lists, [message.list]: { minutes: Math.max(0, Number(message.minutes) || 0) } } });
			lists.tick();
			break;
		case "update":
			await lists.update(message.list);
			break;
		case "dot":
			await saveSettings({ dot: readDot(message.dot) });
			break;
		case "openFolder":
			await mkdir(folder, { recursive: true });
			openFolder(folder);
			break;
	}
}

let started = false;
async function start(): Promise<void> {
	if (started) return;
	started = true;
	await lists.load();
	void refresh();
	lists.tick();
	setInterval(async () => {
		let changed = await lists.scan();
		// Nobody is told when pages are sorted.
		for (const [device, before] of connected) {
			const sets = await readPageSets(profiles, device);
			if (!sets || JSON.stringify(sets) == JSON.stringify(before)) continue;
			connected.set(device, sets);
			changed = true;
		}
		if (changed) void refresh();
		lists.tick();
	}, 5000);
}

socket.on("message", async (raw) => {
	const message: Message = JSON.parse(raw.toString());
	const { event, context, action, payload } = message;
	switch (event) {
		case "didReceiveGlobalSettings":
			// The lists are only read afterwards, as nothing may run before it is known what is allowed to.
			settings = payload?.settings ?? {};
			await start();
			void refresh();
			break;
		case "willAppear": {
			const place = parseContext(context);
			if (!place) break;
			visible.set(context, { ...place, action, settings: payload.settings ?? {} });
			sent.delete(context);
			refreshSoon();
			readSoon(place.device, saved.has(place.device) ? 300 : 0);
			break;
		}
		case "willDisappear": {
			const button = visible.get(context);
			visible.delete(context);
			sent.delete(context);
			inspectors.delete(context);
			if (button) readSoon(button.device);
			break;
		}
		case "didReceiveSettings": {
			const button = visible.get(context);
			if (!button) break;
			visible.set(context, { ...button, settings: (payload.settings ?? {}) as ButtonSettings });
			void refresh();
			break;
		}
		case "keyDown": {
			const button = visible.get(context) ?? { ...parseContext(context)!, action, settings: payload.settings ?? {} };
			// Inside of a multi action, "Update" is not shown anywhere.
			if (action == UPDATE || action == SHOW) await press(button);
			break;
		}
		case "propertyInspectorDidDisappear":
			inspectors.delete(context);
			break;
		case "propertyInspectorDidAppear":
			inspectors.add(context);
			await report(context);
			break;
		case "sendToPlugin":
			await handlePage(context, payload);
			break;
		case "systemDidWakeUp":
			lists.tick();
			break;
	}
});

const register = () => {
	send({ event: values.registerEvent, uuid });
	send({ event: "getGlobalSettings", context: uuid });
};
if (socket.readyState == WebSocket.OPEN) register();
else socket.on("open", register);
// Older versions of OpenDeck do not answer if nothing was saved yet.
setTimeout(() => void start(), 3000);
