import { dotBox, dotLabel, draw, type Face, hasDot, SIZE, wrapTitle } from "../shared/draw.ts";
import {
	type ButtonSettings,
	DEFAULT_DOT,
	DOT_SIZE,
	type DotStyle,
	type ListStatus,
	type PageMessage,
	type PageState,
	readDot,
} from "../shared/settings.ts";

const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const select = (id: string) => element<HTMLSelectElement>(id);
const input = (id: string) => element<HTMLInputElement>(id);

const PRESETS = [0, 5, 15, 30, 60];
const TOTAL = "total:";
const ENTRY = "entry:";

let send: (message: PageMessage) => void = () => {};
let store: () => void = () => {};
let settings: ButtonSettings = {};
let state: PageState | undefined;
let updateOnly = false;
/** The dot while it is being changed, as answers of the plugin can still be about the previous one. */
let editing: DotStyle | undefined;
/** Whether the user wants to type a time, although it is one of the usual ones. */
let customTime = false;

const list = (): ListStatus | undefined => state?.lists.find(({ name }) => name == settings.list);
const dot = (): DotStyle => editing ?? readDot(settings.dot) ?? state?.dot ?? DEFAULT_DOT;

function change(values: Partial<ButtonSettings>): void {
	settings = { ...settings, ...values };
	for (const key of Object.keys(settings) as (keyof ButtonSettings)[]) if (settings[key] === undefined) delete settings[key];
	store();
	render();
}

function fill(target: HTMLSelectElement, options: { value: string; label: string; group?: string }[], value: string): void {
	const contents: (HTMLOptionElement | HTMLOptGroupElement)[] = [];
	const groups = new Map<string, HTMLOptGroupElement>();
	for (const { value, label, group } of options) {
		const option = new Option(label, value);
		if (!group) {
			contents.push(option);
			continue;
		}
		if (!groups.has(group)) {
			const parent = Object.assign(document.createElement("optgroup"), { label: group });
			groups.set(group, parent);
			contents.push(parent);
		}
		groups.get(group)!.append(option);
	}
	// Replacing the options closes the list, so it is left alone if nothing is different.
	const key = JSON.stringify(options);
	if (target.dataset.key != key) {
		target.replaceChildren(...contents);
		target.dataset.key = key;
	}
	if (target.value != value) target.value = value;
}

function setText(id: string, text: string): void {
	if (element(id).textContent != text) element(id).textContent = text;
}

/** What the preview shows. The dot gets an example number if there is nothing new right now, as it could not be moved otherwise. */
function previewFace(): Face {
	const face: Face = { ...(state?.face ?? { title: "", dot: dot() }), dot: dot() };
	if (updateOnly || hasDot(face)) return face;
	return { ...face, count: 3, faded: false };
}

function renderPreview(): void {
	const face = previewFace();
	element("picture").innerHTML = draw(face);
	setText("title", wrapTitle(face.title));
	const handle = element("handle");
	handle.hidden = updateOnly || !hasDot(face);
	const { x, y, width, height } = dotBox(dotLabel(face, face.dot), face.dot);
	const percent = (value: number) => `${(value / SIZE) * 100}%`;
	Object.assign(handle.style, {
		left: percent(x - width / 2),
		top: percent(y - height / 2),
		width: percent(width),
		height: percent(height),
	});
	handle.setAttribute("aria-valuetext", `${Math.round(face.dot.x * 100)}% from the left, ${Math.round(face.dot.y * 100)}% from the top`);

	const example = !updateOnly && state != undefined && !hasDot(state.face);
	setText("hint", example ? "Drag the dot. The 3 is only an example." : "Drag the dot to where you want it.");
}

const time = (milliseconds: number) => new Date(milliseconds).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function moment(milliseconds: number): string {
	const date = new Date(milliseconds);
	return date.toDateString() == new Date().toDateString() ? time(milliseconds) : `${date.toLocaleDateString()}, ${time(milliseconds)}`;
}

function renderUpdates(): void {
	const current = list();
	element("updates").hidden = !current;
	if (!current) return;
	setText("updates-list", `“${current.title}”`);

	const custom = customTime || !PRESETS.includes(current.minutes);
	const choices = element("minutes");
	if (!choices.childElementCount) {
		for (const minutes of [...PRESETS, -1]) {
			const button = document.createElement("button");
			button.type = "button";
			button.setAttribute("role", "radio");
			button.dataset.minutes = `${minutes}`;
			button.textContent = minutes == 0 ? "Only by hand" : minutes < 0 ? "Other" : `${minutes} min`;
			button.addEventListener("click", () => {
				customTime = minutes < 0;
				if (minutes >= 0) send({ type: "minutes", list: settings.list!, minutes });
				render();
				if (minutes < 0) input("custom").focus();
			});
			choices.append(button);
		}
	}
	for (const button of choices.children as HTMLCollectionOf<HTMLElement>) {
		const minutes = Number(button.dataset.minutes);
		button.setAttribute("aria-checked", `${minutes < 0 ? custom : !custom && minutes == current.minutes}`);
	}
	element("custom-field").hidden = !custom;
	if (document.activeElement != input("custom")) input("custom").value = current.minutes ? `${current.minutes}` : "";

	const parts: string[] = [];
	if (!current.ready) parts.push("There is no deck.py in its folder.");
	else if (current.running) parts.push("Updating…");
	else if (current.checked) parts.push(`Last update: ${moment(current.checked)}.`);
	else parts.push("It has not run yet.");
	if (current.ready && !current.running && current.next) parts.push(`Next: ${moment(Math.max(current.next, Date.now()))}.`);
	setText("status", parts.join(" "));
	setText("problem", current.problem ?? "");
	element("log-box").hidden = !current.log;
	setText("log", current.log ?? "");
	element<HTMLButtonElement>("update").disabled = !current.ready || current.running;
}

function render(): void {
	if (!state) return;
	element("page").hidden = false;
	const current = list();

	const names = state.lists.map(({ name, title, ready }) => ({ value: name, label: ready ? title : `${title} (no deck.py)` }));
	const lists = updateOnly ? [{ value: "", label: "All lists" }, ...names] : [{ value: "", label: "Choose a list" }, ...names];
	// A list can be gone while a button still belongs to it.
	if (settings.list && !current) lists.push({ value: settings.list, label: `${settings.list} (missing)` });
	fill(select("list"), lists, settings.list ?? "");
	element("empty").hidden = state.lists.length > 0;
	setText("folder", state.folder);

	const entries = current?.entries ?? [];
	const what = settings.show == "total" ? TOTAL : settings.show == "entry" ? ENTRY + settings.entry : "";
	const shows = [
		{ value: "", label: "Automatic: the next one in the list" },
		{ value: TOTAL, label: "Total of the whole list" },
		...entries.map(({ id, title }) => ({ value: ENTRY + id, label: title, group: "Always the same one" })),
	];
	if (settings.show == "entry" && !entries.some(({ id }) => id == settings.entry)) {
		shows.push({ value: what, label: `${settings.entryTitle ?? settings.entry} (not in the list)`, group: "Always the same one" });
	}
	element("show-field").hidden = updateOnly || !settings.list;
	fill(select("show"), shows, what);

	element("page-field").hidden = updateOnly || settings.show != "total" || !state.canOpenPages;
	const pages = [...new Set([...state.pages, ...(settings.page ? [settings.page] : [])])];
	fill(
		select("target"),
		[{ value: "", label: "Update the list" }, ...pages.map((page) => ({ value: page, label: `Open ${page.replaceAll("_", " ")}` }))],
		settings.page ?? "",
	);

	renderUpdates();

	element("picture-section").hidden = updateOnly || !settings.list;
	const picture = settings.picture ?? "";
	const embedded = picture.startsWith("data:");
	const address = input("address");
	if (document.activeElement != address) address.value = embedded ? "" : picture;
	address.placeholder = embedded ? "A picture was chosen" : "Web address or path";
	element<HTMLButtonElement>("clear").disabled = !picture;
	setText("picture-problem", state.pictureProblem ?? "");

	element("dot-section").hidden = updateOnly;
	element("dot-all").setAttribute("aria-checked", `${!settings.dot}`);
	element("dot-own").setAttribute("aria-checked", `${Boolean(settings.dot)}`);
	const { size, color, number } = dot();
	input("size").value = `${size}`;
	input("color").value = color;
	input("number").checked = number;
	renderPreview();
}

/** Shows a change of the dot right away. It is only saved once the user is done with it. */
function editDot(values: Partial<DotStyle>, done: boolean): void {
	const changed = { ...dot(), ...values };
	editing = changed;
	if (done) {
		if (settings.dot) change({ dot: changed });
		else {
			send({ type: "dot", dot: changed });
			if (state) state.dot = changed;
		}
		editing = undefined;
	}
	renderPreview();
}

/** Corners and the middle of the sides are where most people want it. */
function snap(value: number): number {
	for (const line of [DEFAULT_DOT.y, 0.5, DEFAULT_DOT.x]) if (Math.abs(value - line) < 0.045) return line;
	return Math.round(value * 1000) / 1000;
}

function makeDraggable(): void {
	const handle = element("handle");
	let offset = { x: 0, y: 0 };
	const position = (event: PointerEvent) => {
		const { left, top, width, height } = element("picture").getBoundingClientRect();
		return { x: (event.clientX - left) / width, y: (event.clientY - top) / height };
	};
	const centre = () => {
		const face = previewFace();
		const { x, y } = dotBox(dotLabel(face, face.dot), face.dot);
		return { x: x / SIZE, y: y / SIZE };
	};
	const move = (event: PointerEvent, done: boolean) => {
		const { x, y } = position(event);
		const inside = (value: number) => Math.min(1, Math.max(0, value));
		editDot({ x: snap(inside(x - offset.x)), y: snap(inside(y - offset.y)) }, done);
	};
	handle.addEventListener("pointerdown", (event) => {
		event.preventDefault();
		handle.setPointerCapture(event.pointerId);
		handle.classList.add("dragging");
		const [start, middle] = [position(event), centre()];
		offset = { x: start.x - middle.x, y: start.y - middle.y };
	});
	handle.addEventListener("pointermove", (event) => {
		if (handle.classList.contains("dragging")) move(event, false);
	});
	handle.addEventListener("pointerup", (event) => {
		if (!handle.classList.contains("dragging")) return;
		handle.classList.remove("dragging");
		move(event, true);
	});
	handle.addEventListener("pointercancel", () => {
		handle.classList.remove("dragging");
		editing = undefined;
		renderPreview();
	});
	handle.addEventListener("keydown", (event) => {
		const step = event.shiftKey ? 0.1 : 0.02;
		const moves: { [key: string]: [number, number] } = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step],
		};
		const by = moves[event.key];
		if (!by) return;
		event.preventDefault();
		const { x, y } = centre();
		editDot({ x: Math.min(1, Math.max(0, x + by[0])), y: Math.min(1, Math.max(0, y + by[1])) }, true);
	});
}

/** Pictures are saved with the button, so they are made as small as they are shown. */
async function embed(file: File): Promise<string> {
	const url = URL.createObjectURL(file);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		const canvas = Object.assign(document.createElement("canvas"), { width: SIZE * 2, height: SIZE * 2 });
		const scale = Math.max(canvas.width / (image.naturalWidth || 1), canvas.height / (image.naturalHeight || 1));
		const [width, height] = [image.naturalWidth * scale, image.naturalHeight * scale];
		const context = canvas.getContext("2d")!;
		context.imageSmoothingQuality = "high";
		context.drawImage(image, (canvas.width - width) / 2, (canvas.height - height) / 2, width, height);
		return canvas.toDataURL("image/png");
	} finally {
		URL.revokeObjectURL(url);
	}
}

function listen(): void {
	select("list").addEventListener("change", ({ currentTarget }) => {
		customTime = false;
		// What it shows belongs to the previous list.
		change({
			list: (currentTarget as HTMLSelectElement).value || undefined,
			show: undefined,
			entry: undefined,
			entryTitle: undefined,
			page: undefined,
		});
	});
	select("show").addEventListener("change", ({ currentTarget }) => {
		const { value } = currentTarget as HTMLSelectElement;
		if (value.startsWith(ENTRY)) {
			const entry = value.slice(ENTRY.length);
			change({ show: "entry", entry, entryTitle: list()?.entries.find(({ id }) => id == entry)?.title ?? settings.entryTitle });
		} else change({ show: value == TOTAL ? "total" : undefined, entry: undefined, entryTitle: undefined });
	});
	select("target").addEventListener("change", () => change({ page: select("target").value || undefined }));
	element("open-folder").addEventListener("click", () => send({ type: "openFolder" }));
	element("update").addEventListener("click", () => send({ type: "update", list: settings.list! }));
	input("custom").addEventListener("change", () => {
		const minutes = Number(input("custom").value);
		if (minutes > 0) {
			customTime = !PRESETS.includes(minutes);
			send({ type: "minutes", list: settings.list!, minutes });
		}
	});

	input("address").addEventListener("change", () => change({ picture: input("address").value.trim() || undefined }));
	element("choose").addEventListener("click", () => input("file").click());
	element("clear").addEventListener("click", () => {
		input("address").value = "";
		change({ picture: undefined });
	});
	input("file").addEventListener("change", async () => {
		const file = input("file").files?.[0];
		input("file").value = "";
		if (!file) return;
		try {
			change({ picture: await embed(file) });
		} catch {
			setText("picture-problem", "This file could not be read as a picture");
		}
	});

	input("size").min = `${DOT_SIZE.min}`;
	input("size").max = `${DOT_SIZE.max}`;
	input("size").addEventListener("input", () => editDot({ size: Number(input("size").value) }, false));
	input("size").addEventListener("change", () => editDot({ size: Number(input("size").value) }, true));
	input("color").addEventListener("input", () => editDot({ color: input("color").value }, false));
	input("color").addEventListener("change", () => editDot({ color: input("color").value }, true));
	input("number").addEventListener("change", () => editDot({ number: input("number").checked }, true));
	element("dot-all").addEventListener("click", () => change({ dot: undefined }));
	element("dot-own").addEventListener("click", () => change({ dot: dot() }));
	element("reset").addEventListener("click", () => {
		editDot(DEFAULT_DOT, true);
		render();
	});
	makeDraggable();
}

function connect(port: number | string, uuid: string, registerEvent: string, _info: string, actionInfo: string): void {
	const { action, context, payload } = JSON.parse(actionInfo);
	settings = payload.settings ?? {};
	updateOnly = action.endsWith(".update");
	const socket = new WebSocket(`ws://127.0.0.1:${port}`);
	send = (message) => socket.send(JSON.stringify({ event: "sendToPlugin", action, context: uuid, payload: message }));
	store = () => socket.send(JSON.stringify({ event: "setSettings", context: uuid, payload: settings }));
	socket.addEventListener("open", () => {
		socket.send(JSON.stringify({ event: registerEvent, uuid }));
		listen();
		send({ type: "ready" });
	});
	socket.addEventListener("message", ({ data }) => {
		const message = JSON.parse(data);
		if (message.context && message.context != context) return;
		if (message.event == "sendToPropertyInspector" && message.payload?.type == "state") {
			state = message.payload;
			render();
		} else if (message.event == "didReceiveSettings") {
			settings = message.payload.settings ?? {};
			render();
		}
	});
}

// OpenDeck calls this once the page has loaded.
Object.assign(window, { connectElgatoStreamDeckSocket: connect, connectOpenActionSocket: connect });
