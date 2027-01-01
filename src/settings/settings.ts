/** The settings of a button. OpenDeck loads this page while the button is selected. */

import {
	type ButtonSettings,
	DEFAULT_DOT,
	type ListStatus,
	readDot,
	type SettingsMessage,
	type SettingsState,
} from "../shared/settings.ts";
import { button, type Choice, element, fill, input, select, setText } from "./dom.ts";
import { DotEditor } from "./dot-editor.ts";
import { embed } from "./picture.ts";
import { UpdateSection } from "./update-section.ts";

const TOTAL = "total:";
const ENTRY = "entry:";

interface Host {
	send(message: SettingsMessage): void;
	save(settings: ButtonSettings): void;
}

class SettingsPage {
	#host: Host;
	#settings: ButtonSettings;
	/** Whether this is for the "Update" button, which only needs a list. */
	#updateOnly: boolean;
	#state: SettingsState | undefined;
	#dotEditor: DotEditor;
	#updateSection: UpdateSection;

	constructor(host: Host, settings: ButtonSettings, updateOnly: boolean) {
		this.#host = host;
		this.#settings = settings;
		this.#updateOnly = updateOnly;
		this.#updateSection = new UpdateSection((message) => host.send(message));
		this.#dotEditor = new DotEditor((dot) => {
			if (this.#settings.dot) return this.#change({ dot });
			host.send({ type: "dot", dot });
			if (this.#state) this.#state.dot = dot;
		});
		this.#listen();
	}

	/** Takes over what the plugin reports. */
	setState(state: SettingsState): void {
		this.#state = state;
		this.#render();
	}

	/** Takes over settings that were changed somewhere else. */
	setSettings(settings: ButtonSettings): void {
		this.#settings = settings;
		this.#render();
	}

	#change(values: Partial<ButtonSettings>): void {
		const settings = Object.entries({ ...this.#settings, ...values }).filter(([, value]) => value !== undefined);
		this.#settings = Object.fromEntries(settings);
		this.#host.save(this.#settings);
		this.#render();
	}

	get #list(): ListStatus | undefined {
		return this.#state?.lists.find(({ name }) => name == this.#settings.list);
	}

	get #dot() {
		return readDot(this.#settings.dot) ?? this.#state?.dot ?? DEFAULT_DOT;
	}

	#render(): void {
		if (!this.#state) return;
		element("page").hidden = false;
		this.#renderLists(this.#state);
		this.#renderShows();
		this.#renderPages(this.#state);
		this.#updateSection.render(this.#list);
		this.#renderPicture(this.#state);

		element("dot-section").hidden = this.#updateOnly;
		element("dot-all").setAttribute("aria-checked", `${!this.#settings.dot}`);
		element("dot-own").setAttribute("aria-checked", `${Boolean(this.#settings.dot)}`);
		this.#dotEditor.render({ ...this.#state.face, dot: this.#dot });
	}

	#renderLists({ lists, folder }: SettingsState): void {
		const { list } = this.#settings;
		const choices: Choice[] = [
			{ value: "", label: this.#updateOnly ? "All lists" : "Choose a list" },
			...lists.map(({ name, title, ready }) => ({ value: name, label: ready ? title : `${title} (no deck.py)` })),
		];
		// A list can be gone while a button still belongs to it.
		if (list && !this.#list) choices.push({ value: list, label: `${list} (missing)` });
		fill(select("list"), choices, list ?? "");
		element("empty").hidden = lists.length > 0;
		setText("folder", folder);
	}

	#renderShows(): void {
		const { list, show, entry, entryTitle } = this.#settings;
		const entries = this.#list?.entries ?? [];
		const group = "Always the same one";
		const choices: Choice[] = [
			{ value: "", label: "Automatic: the next one in the list" },
			{ value: TOTAL, label: "Total of the whole list" },
			...entries.map(({ id, title }) => ({ value: ENTRY + id, label: title, group })),
		];
		if (show == "entry" && !entries.some(({ id }) => id == entry)) {
			choices.push({ value: `${ENTRY}${entry}`, label: `${entryTitle ?? entry} (not in the list)`, group });
		}
		element("show-field").hidden = this.#updateOnly || !list;
		fill(select("show"), choices, show == "total" ? TOTAL : show == "entry" ? `${ENTRY}${entry}` : "");
	}

	#renderPages({ pages, canOpenPages }: SettingsState): void {
		const { show, page } = this.#settings;
		// It can also be a name, if the settings were written by hand.
		const target = pages.find(({ id }) => id == page) ?? pages.find(({ name }) => name == page);
		const choices: Choice[] = [
			{ value: "", label: "Update the list" },
			...pages.map(({ id, name }) => ({ value: id, label: `Open ${name}` })),
		];
		if (page && !target) choices.push({ value: page, label: `Open ${page} (missing)` });
		element("page-field").hidden = this.#updateOnly || show != "total" || !canOpenPages;
		fill(select("target"), choices, target?.id ?? page ?? "");
	}

	#renderPicture({ pictureProblem }: SettingsState): void {
		const { list, picture = "" } = this.#settings;
		const isEmbedded = picture.startsWith("data:");
		const address = input("address");
		element("picture-section").hidden = this.#updateOnly || !list;
		if (document.activeElement != address) address.value = isEmbedded ? "" : picture;
		address.placeholder = isEmbedded ? "A picture was chosen" : "Web address or path";
		button("clear").disabled = !picture;
		setText("picture-problem", pictureProblem ?? "");
	}

	#listen(): void {
		select("list").addEventListener("change", () =>
			// What it shows belongs to the previous list.
			this.#change({
				list: select("list").value || undefined,
				show: undefined,
				entry: undefined,
				entryTitle: undefined,
				page: undefined,
			}),
		);
		select("show").addEventListener("change", () => {
			const { value } = select("show");
			if (value.startsWith(ENTRY)) {
				const entry = value.slice(ENTRY.length);
				const title = this.#list?.entries.find(({ id }) => id == entry)?.title;
				this.#change({ show: "entry", entry, entryTitle: title ?? this.#settings.entryTitle });
			} else this.#change({ show: value == TOTAL ? "total" : undefined, entry: undefined, entryTitle: undefined });
		});
		select("target").addEventListener("change", () => this.#change({ page: select("target").value || undefined }));
		button("open-folder").addEventListener("click", () => this.#host.send({ type: "openFolder" }));

		input("address").addEventListener("change", () => this.#change({ picture: input("address").value.trim() || undefined }));
		button("choose").addEventListener("click", () => input("file").click());
		button("clear").addEventListener("click", () => this.#change({ picture: undefined }));
		input("file").addEventListener("change", async () => {
			const file = input("file").files?.[0];
			input("file").value = "";
			if (!file) return;
			try {
				this.#change({ picture: await embed(file) });
			} catch {
				setText("picture-problem", "This file could not be read as a picture");
			}
		});

		button("dot-all").addEventListener("click", () => this.#change({ dot: undefined }));
		button("dot-own").addEventListener("click", () => this.#change({ dot: this.#dot }));
	}
}

function connect(port: number | string, uuid: string, registerEvent: string, _info: string, actionInfo: string): void {
	const { action, context, payload } = JSON.parse(actionInfo);
	const socket = new WebSocket(`ws://127.0.0.1:${port}`);
	const send = (message: object) => socket.send(JSON.stringify(message));
	const host: Host = {
		send: (message) => send({ event: "sendToPlugin", action, context: uuid, payload: message }),
		save: (settings) => send({ event: "setSettings", context: uuid, payload: settings }),
	};
	// It stays hidden until the plugin has answered.
	const page = new SettingsPage(host, payload.settings ?? {}, action.endsWith(".update"));
	socket.addEventListener("open", () => {
		send({ event: registerEvent, uuid });
		host.send({ type: "ready" });
	});
	socket.addEventListener("message", ({ data }) => {
		const message = JSON.parse(data);
		if (message.context && message.context != context) return;
		if (message.event == "sendToPropertyInspector" && message.payload?.type == "state") page.setState(message.payload);
		else if (message.event == "didReceiveSettings") page.setSettings(message.payload.settings ?? {});
	});
}

// OpenDeck calls this once the page has loaded.
Object.assign(window, { connectElgatoStreamDeckSocket: connect, connectOpenActionSocket: connect });
