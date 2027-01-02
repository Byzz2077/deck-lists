/** Runs the finished plugin, with something that behaves like OpenDeck. */

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";

import { WebSocket, WebSocketServer } from "ws";

import { SHOW, UPDATE } from "../src/plugin/buttons.ts";
import type { ButtonSettings, PluginSettings, SettingsMessage, SettingsState } from "../src/shared/settings.ts";
import { FakeProject, isRunning, sleep, temporary, until } from "./helpers.ts";

const PLUGIN = "com.byzz2077.deck-lists.sdPlugin";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Message = any;

class Host {
	readonly root = temporary();
	readonly scripts = join(this.root, "scripts");
	readonly received: Message[] = [];
	readonly shown = new Map<string, { image: string; title: string }>();
	settings: PluginSettings = {};
	#server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
	#socket: WebSocket | undefined;
	#process: ChildProcess | undefined;
	#log = "";

	constructor() {
		cpSync(`dist/${PLUGIN}`, join(this.root, "config", "plugins", PLUGIN), { recursive: true });
		mkdirSync(this.scripts);
		this.#server.on("connection", (socket) => {
			socket.on("message", (data) => {
				const message = JSON.parse(data.toString());
				this.received.push(message);
				const { event, context, payload } = message;
				if (event == "registerPlugin") this.#socket = socket;
				if (event == "getGlobalSettings") this.send({ event: "didReceiveGlobalSettings", payload: { settings: this.settings } });
				if (event == "setGlobalSettings") this.settings = payload;
				const shown = this.shown.get(context);
				if (event == "setImage" && shown) shown.image = Buffer.from(payload.image.split(",")[1], "base64").toString();
				if (event == "setTitle" && shown) shown.title = payload.title;
			});
		});
	}

	async start() {
		await until("the server is listening", () => this.#server.address());
		this.#process = spawn(
			process.execPath,
			[
				"plugin.js",
				"-port",
				`${(this.#server.address() as { port: number }).port}`,
				"-pluginUUID",
				PLUGIN,
				"-registerEvent",
				"registerPlugin",
				"-info",
				"{}",
			],
			{
				cwd: join(this.root, "config", "plugins", PLUGIN),
				env: { ...process.env, DECK_SCRIPTS: this.scripts, XDG_DATA_HOME: join(this.root, "data"), APPDATA: join(this.root, "data") },
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		for (const stream of [this.#process.stdout!, this.#process.stderr!]) stream.on("data", (chunk) => (this.#log += chunk));
		await until("the plugin has registered", () => this.#socket);
	}

	get running() {
		return this.#process != undefined && this.#process.exitCode == null && this.#process.signalCode == null;
	}

	get log() {
		return this.#log;
	}

	async stop() {
		this.#socket?.close();
		this.#socket = undefined;
		await until("the plugin has ended", () => !this.running);
	}

	async close() {
		if (this.running) await this.stop();
		this.#server.close();
	}

	send(message: Message) {
		this.#socket!.send(JSON.stringify(message));
	}

	savePage(page: string, keys: { position: number; settings: ButtonSettings }[]) {
		const folder = join(this.root, "config", "profiles", "d");
		mkdirSync(folder, { recursive: true });
		const saved = keys.map(({ position, settings }) => ({ context: `Keypad.${position}.0`, action: { uuid: SHOW }, settings }));
		writeFileSync(join(folder, `${page}.json`), JSON.stringify({ keys: [null, ...saved] }));
	}

	connectPages(pages: string[], names = {}) {
		const sets = pages.length ? [{ name: "Forum", pages }] : [];
		writeFileSync(join(this.root, "config", "profiles", "d.json"), JSON.stringify({ selected_profile: "Forum", page_sets: sets, names }));
	}

	appear(slot: string, settings: ButtonSettings, action = SHOW) {
		const context = `d.${slot}.0`;
		this.shown.set(context, { image: "", title: "" });
		this.send({ event: "willAppear", action, context, device: "d", payload: { settings } });
	}

	disappear(slot: string, action = SHOW) {
		this.shown.delete(`d.${slot}.0`);
		this.send({ event: "willDisappear", action, context: `d.${slot}.0`, device: "d", payload: { settings: {} } });
	}

	press(slot: string, action = SHOW) {
		this.send({ event: "keyDown", action, context: `d.${slot}.0`, device: "d", payload: { settings: {} } });
	}

	page(slot: string, payload: SettingsMessage, action = SHOW) {
		this.send({ event: "sendToPlugin", action, context: `d.${slot}.0`, payload });
	}

	title = (slot: string) => this.shown.get(`d.${slot}.0`)?.title;
	image = (slot: string) => this.shown.get(`d.${slot}.0`)?.image ?? "";
	events = (event: string) => this.received.filter((message) => message.event == event);
	state = (slot: string): SettingsState | undefined =>
		this.received.findLast((message) => message.event == "sendToPropertyInspector" && message.context == `d.${slot}.0`)?.payload;
}

const LIST: ButtonSettings = { list: "forum" };
let host: Host;
let forum: FakeProject;

before(async () => {
	host = new Host();
	forum = new FakeProject(host.scripts);
	host.savePage("Forum", [
		{ position: 0, settings: LIST },
		{ position: 1, settings: LIST },
	]);
	await host.start();
});
after(() => host.close());

test("A new list waits for a press, and nothing runs by itself", async () => {
	host.appear("Default.Keypad.0", {});
	host.appear("Default.Keypad.1", { ...LIST, show: "total" });
	await until(
		"both are drawn",
		() => host.title("Default.Keypad.0") == "Choose a\nlist" && host.image("Default.Keypad.1").includes("Press to"),
	);
	await sleep(300);
	assert.deepEqual(forum.runs, []);
	host.press("Default.Keypad.1");
	await until(
		"the total is shown",
		() => host.title("Default.Keypad.1") == "Forum" && host.image("Default.Keypad.1").includes(">2</text>"),
	);
});

test("Automatic buttons go on where a page that is not shown has ended", async () => {
	forum.change({ items: ["A", "B", "C"].map((title) => ({ id: title, title, count: 1 })) });
	host.appear("Forum_Page_2.Keypad.0", LIST);
	host.appear("Default.Keypad.2", { list: "forum" }, UPDATE);
	await until("the button is there", () => host.image("Default.Keypad.2"));
	// The previous run has only just finished.
	host.page("Default.Keypad.2", { type: "ready" }, UPDATE);
	await until("the page knows the list", () => host.state("Default.Keypad.2")?.lists[0]?.checked);
	await sleep(10_100);
	host.press("Default.Keypad.2", UPDATE);
	await until("the third entry is shown", () => host.title("Forum_Page_2.Keypad.0") == "C");

	for (const slot of ["Default.Keypad.0", "Default.Keypad.1", "Default.Keypad.2", "Forum_Page_2.Keypad.0"]) host.disappear(slot);
	host.appear("Forum.Keypad.0", LIST);
	host.appear("Forum.Keypad.1", LIST);
	await until("the first two are shown", () => host.title("Forum.Keypad.0") == "A" && host.title("Forum.Keypad.1") == "B");

	// Sorting the pages in OpenDeck is noticed by itself.
	host.savePage("Forum_Page_2", [{ position: 0, settings: LIST }]);
	host.connectPages(["Forum_Page_2", "Forum"]);
	await until("the page comes second", () => host.title("Forum.Keypad.0") == "B" && host.title("Forum.Keypad.1") == "C");
	host.connectPages([]);
	await until("the page is first again", () => host.title("Forum.Keypad.0") == "A");
	host.savePage("Forum_Page_2", []);
});

test("Pressing an entry opens its link, tells the script and turns the button grey", async () => {
	forum.set({
		items: [
			{ id: "A", title: "A", count: 3, url: "https://example.com/a" },
			{ id: "B", title: "B", count: 1 },
		],
	});
	await sleep(10_100);
	host.appear("Forum.Keypad.2", { list: "forum" }, UPDATE);
	await until("it is drawn", () => host.image("Forum.Keypad.2"));
	host.press("Forum.Keypad.2", UPDATE);
	await until("the number is there", () => host.image("Forum.Keypad.0").includes(">3</text>"));
	assert.ok(!host.image("Forum.Keypad.0").includes('filter="url(#grey)"'));

	host.press("Forum.Keypad.0");
	await until(
		"it is grey, and the number is gone",
		() => host.image("Forum.Keypad.0").includes('filter="url(#grey)"') && !host.image("Forum.Keypad.0").includes(">3</text>"),
	);
	assert.deepEqual(host.events("openUrl").at(-1).payload, { url: "https://example.com/a" });
	assert.equal(forum.runs.at(-1), "run --pressed A");
});

test("Settings of a list and the dot are saved, and a timer starts to run it", async () => {
	const runs = forum.runs.length;
	host.page("Forum.Keypad.0", { type: "ready" });
	await until("the page has everything", () => host.state("Forum.Keypad.0"));
	const state = host.state("Forum.Keypad.0")!;
	assert.equal(state.folder, host.scripts);
	assert.deepEqual(state.pages, [
		{ id: "Forum", name: "Forum" },
		{ id: "Forum_Page_2", name: "Forum Page 2" },
	]);
	assert.equal(state.canOpenPages, false);
	assert.deepEqual(state.lists[0]!.entries, [
		{ id: "A", title: "A" },
		{ id: "B", title: "B" },
	]);

	host.connectPages(["Forum_Page_2", "Forum"], { Forum: "News" });
	await until("the page shows the new names", () => host.state("Forum.Keypad.0")?.pages[1]?.name == "Forum, News");
	host.connectPages([]);

	host.page("Forum.Keypad.0", { type: "minutes", list: "forum", minutes: 0.01 });
	await until("it runs by itself", () => forum.runs.length > runs);
	host.page("Forum.Keypad.0", { type: "minutes", list: "forum", minutes: 30 });
	await until("the time is saved", () => host.settings.lists?.forum?.minutes == 30);

	host.page("Forum.Keypad.0", { type: "limit", list: "forum", limit: 20 });
	await until("the limit is saved", () => host.state("Forum.Keypad.0")?.lists[0]?.limit == 20);
	assert.deepEqual(host.settings.lists?.forum, { minutes: 30, limit: 20 });

	const dot = { x: 0.2, y: 0.8, size: 60, color: "#0000ff", number: true };
	host.page("Forum.Keypad.0", { type: "dot", dot });
	await until("the new dot is drawn", () => host.image("Forum.Keypad.1").includes('fill="#0000ff"'));
	assert.deepEqual(host.settings.dot, dot);
	// A button with a look of its own keeps it.
	host.send({
		event: "didReceiveSettings",
		action: SHOW,
		context: "d.Forum.Keypad.1.0",
		payload: { settings: { ...LIST, dot: { ...dot, color: "#00ff00" } } },
	});
	await until("only this one is green", () => host.image("Forum.Keypad.1").includes('fill="#00ff00"'));
	assert.ok(!host.image("Forum.Keypad.0").includes("#00ff00"));
});

test("Pictures are taken from the button, the script and the icons folder, in this order", async () => {
	const svg = (name: string) => `<svg xmlns="http://www.w3.org/2000/svg" id="${name}"/>`;
	const shows = (name: string) => host.image("Forum.Keypad.0").includes(Buffer.from(svg(name)).toString("base64"));
	const use = (picture?: string) =>
		host.send({ event: "didReceiveSettings", action: SHOW, context: "d.Forum.Keypad.0.0", payload: { settings: { ...LIST, picture } } });
	mkdirSync(join(forum.folder, "icons"));
	writeFileSync(join(forum.folder, "icons", "A.svg"), svg("named"));
	writeFileSync(join(forum.folder, "listed.svg"), svg("listed"));
	writeFileSync(join(host.root, "chosen.svg"), svg("chosen"));

	use();
	await until("the icon is shown", () => shows("named"));
	forum.change({ items: [{ id: "A", title: "A", image: "listed.svg" }] });
	await sleep(10_100);
	host.press("Forum.Keypad.2", UPDATE);
	await until("the picture of the script is shown", () => shows("listed"));
	use(`"${join(host.root, "chosen.svg")}"`);
	await until("the picture of the button is shown", () => shows("chosen"));
	use(join(host.root, "missing.png"));
	await until("the next one is used", () => shows("listed"));
	await until("the page says why", () => host.state("Forum.Keypad.0")?.pictureProblem?.includes("There is no file"));
});

test("A list cannot show files from outside of its folder", async () => {
	forum.change({ items: [{ id: "B", title: "B", image: "../../chosen.svg" }] });
	host.send({ event: "didReceiveSettings", action: SHOW, context: "d.Forum.Keypad.0.0", payload: { settings: LIST } });
	await sleep(10_100);
	host.press("Forum.Keypad.2", UPDATE);
	await until("the page says why", () => host.state("Forum.Keypad.0")?.pictureProblem?.includes("not in the folder of the script"));
	assert.match(host.image("Forum.Keypad.0"), />B<\/text>/);
});

test("Everything is still there after a restart, and scripts do not outlive the plugin", async () => {
	forum.change({ items: [{ id: "A", title: "A", count: 4 }] });
	await sleep(10_100);
	host.press("Forum.Keypad.2", UPDATE);
	await until("the new number is there", () => host.image("Forum.Keypad.0").includes(">4</text>"));

	forum.change({ mode: "endless" });
	await sleep(10_100);
	host.press("Forum.Keypad.2", UPDATE);
	await until("the script is running", () => existsSync(join(forum.folder, "child.txt")));
	const child = await until("it has started something", () => Number(readFileSync(join(forum.folder, "child.txt"), "utf8")));
	await host.stop();
	await until("nothing is left", () => !isRunning(child));

	await host.start();
	host.appear("Forum.Keypad.0", LIST);
	await until("the last known number is there", () => host.image("Forum.Keypad.0").includes(">4</text>"));
	assert.equal(host.log.includes("Unexpected problem"), false, host.log);
});
