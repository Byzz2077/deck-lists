/** Puts the parts of the plugin together, and hands on what OpenDeck reports. */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { SettingsMessage } from "../shared/settings.ts";
import { type Button, parseContext, SHOW, UPDATE } from "./buttons.ts";
import { Connection, type Received } from "./connection.ts";
import { Deck } from "./deck.ts";
import { Inspectors } from "./inspectors.ts";
import { Lists } from "./lists.ts";
import { Pictures } from "./pictures.ts";
import { Preferences } from "./preferences.ts";
import { Profiles } from "./profiles.ts";
import { stopAll } from "./runner.ts";
import { dataFolder, inspectSystem, openFolder, openPage } from "./system.ts";
import { coalesce, settle } from "./timing.ts";

function exit(): never {
	stopAll();
	process.exit(0);
}
const connection = new Connection(process.argv.slice(2), exit);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, exit);
// A mistake in one place should not take all buttons down.
process.on("uncaughtException", (error) => console.error("Unexpected problem:", error));
process.on("unhandledRejection", (error) => console.error("Unexpected problem:", error));

const system = await inspectSystem();
const data = dataFolder();

const preferences = new Preferences((settings) => connection.saveSettings(settings));
const pictures = new Pictures(join(data, "pictures"));
// Plugins are in the "plugins" folder of OpenDeck's configuration, next to its "profiles".
const profiles = new Profiles(join(process.cwd(), "..", "..", "profiles"));
const lists = new Lists({
	// The variable is meant for tests, and for scripts that are kept somewhere else.
	folder: process.env.DECK_SCRIPTS || join(system.documents, "Deck Scripts"),
	memory: join(data, "lists.json"),
	minutes: (list) => preferences.minutes(list),
	limit: (list) => preferences.limit(list),
	changed: () => void refresh(),
});
const services = { connection, lists, pictures, preferences, profiles };
const deck = new Deck(services);
const inspectors = new Inspectors(services, deck, system.app != undefined);

/** Brings everything that can be seen up to date. */
const refresh = coalesce(async () => {
	await deck.draw();
	await inspectors.report();
});
/** Every button of a page is told about separately, so wait for all of them before anything is drawn. */
const refreshSoon = settle(() => void refresh());

const reading = new Map<string, (delay: number) => void>();
/** Reads the pages of a device again, once it has settled. OpenDeck saves them when another one is opened. */
function readSoon(device: string, delay = 300): void {
	let read = reading.get(device);
	if (!read) {
		read = settle(async () => {
			if (await profiles.read(device)) void refresh();
		});
		reading.set(device, read);
	}
	read(delay);
}

async function press(button: Button): Promise<void> {
	const { list: name, page: target, show } = button.settings;
	const alert = () => connection.send({ event: "showAlert", context: button.context });
	if (button.action == UPDATE) {
		await (name ? lists.update(name) : lists.updateAll());
		return;
	}
	const list = lists.get(name);
	if (!list?.ready) return alert();
	if (!list.entries || (show == "total" && !(target && system.app))) {
		await lists.update(list.name);
		return;
	}
	if (show == "total") {
		// Older versions of OpenDeck would create a page that does not exist.
		const page = profiles.find(button.device, target!);
		if (!page) return alert();
		await openPage(system.app!, button.device, page.id).catch((error) => {
			console.error("Could not open the page:", error);
			alert();
		});
		return;
	}
	const entry = deck.entryOf(button);
	if (!entry) return;
	if (entry.url) connection.send({ event: "openUrl", payload: { url: entry.url } });
	if (!(await lists.press(list.name, entry.id))) alert();
}

async function handleSettingsPage(context: string, message: SettingsMessage): Promise<void> {
	switch (message.type) {
		case "ready":
			pictures.forgetFailures();
			await lists.scan();
			await inspectors.open(context);
			break;
		case "minutes":
			preferences.setMinutes(message.list, message.minutes);
			void refresh();
			lists.tick();
			break;
		case "limit":
			preferences.setLimit(message.list, message.limit);
			void refresh();
			break;
		case "update":
			await lists.update(message.list);
			break;
		case "dot":
			preferences.dot = message.dot;
			void refresh();
			break;
		case "openFolder":
			await mkdir(lists.folder, { recursive: true });
			openFolder(lists.folder);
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
		const changes = await Promise.all([lists.scan(), profiles.readAll()]);
		if (changes.some(Boolean)) void refresh();
		lists.tick();
	}, 5000);
}

connection.register(async (message: Received) => {
	switch (message.event) {
		case "didReceiveGlobalSettings":
			// The lists are only read afterwards, as nothing may run before it is known what is allowed to.
			preferences.load(message.payload?.settings ?? {});
			await start();
			void refresh();
			break;
		case "willAppear": {
			const place = parseContext(message.context);
			if (!place) break;
			deck.appear({ ...place, action: message.action, settings: message.payload.settings ?? {} });
			refreshSoon(20);
			readSoon(place.device, profiles.isKnown(place.device) ? 300 : 0);
			break;
		}
		case "willDisappear": {
			const button = deck.get(message.context);
			deck.disappear(message.context);
			inspectors.close(message.context);
			if (button) readSoon(button.device);
			break;
		}
		case "didReceiveSettings":
			deck.change(message.context, message.payload.settings ?? {});
			void refresh();
			break;
		case "keyDown": {
			const { action, context, payload } = message;
			const place = parseContext(context);
			// Inside of a multi action, "Update" may not be shown anywhere.
			const button = deck.get(context) ?? (place && { ...place, action, settings: payload.settings ?? {} });
			if (button && (action == UPDATE || action == SHOW)) await press(button);
			break;
		}
		case "propertyInspectorDidAppear":
			await inspectors.open(message.context);
			break;
		case "propertyInspectorDidDisappear":
			inspectors.close(message.context);
			break;
		case "sendToPlugin":
			await handleSettingsPage(message.context, message.payload);
			break;
		case "systemDidWakeUp":
			lists.tick();
			break;
	}
});
// Older versions of OpenDeck do not answer if nothing was saved yet.
setTimeout(() => void start(), 3000);
