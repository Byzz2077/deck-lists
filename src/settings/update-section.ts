/** When a list is updated, and how that went the last time. */

import { LIMIT, type ListStatus, type SettingsMessage } from "../shared/settings.ts";
import { button, element, input, setText } from "./dom.ts";

const PRESETS = [0, 5, 15, 30, 60];
const OTHER = -1;

const time = (milliseconds: number) => new Date(milliseconds).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
function moment(milliseconds: number): string {
	const date = new Date(milliseconds);
	return date.toDateString() == new Date().toDateString() ? time(milliseconds) : `${date.toLocaleDateString()}, ${time(milliseconds)}`;
}

function describe({ ready, running, checked, next }: ListStatus): string {
	if (!ready) return "There is no deck.py in its folder.";
	if (running) return "Updating…";
	const last = checked ? `Last update: ${moment(checked)}.` : "It has not run yet.";
	return next ? `${last} Next: ${moment(Math.max(next, Date.now()))}.` : last;
}

export class UpdateSection {
	#list: ListStatus | undefined;
	#send: (message: SettingsMessage) => void;
	/** Whether the user wants to type a time, although it is one of the usual ones. */
	#isTyping = false;

	constructor(send: (message: SettingsMessage) => void) {
		this.#send = send;
		element("minutes").append(...[...PRESETS, OTHER].map((minutes) => this.#choice(minutes)));
		input("custom").addEventListener("change", () => {
			const minutes = Number(input("custom").value);
			if (!(minutes > 0)) return;
			this.#isTyping = !PRESETS.includes(minutes);
			this.#setMinutes(minutes);
		});
		input("limit").min = `${LIMIT.min}`;
		input("limit").max = `${LIMIT.max}`;
		input("limit").addEventListener("change", () => {
			const limit = Math.min(LIMIT.max, Math.max(LIMIT.min, Number(input("limit").value) || LIMIT.default));
			input("limit").value = `${limit}`;
			if (this.#list) this.#send({ type: "limit", list: this.#list.name, limit });
		});
		button("update").addEventListener("click", () => this.#list && send({ type: "update", list: this.#list.name }));
	}

	#choice(minutes: number): HTMLButtonElement {
		const choice = document.createElement("button");
		choice.type = "button";
		choice.setAttribute("role", "radio");
		choice.dataset.minutes = `${minutes}`;
		choice.textContent = minutes == 0 ? "Only by hand" : minutes == OTHER ? "Other" : `${minutes} min`;
		choice.addEventListener("click", () => {
			this.#isTyping = minutes == OTHER;
			if (minutes != OTHER) this.#setMinutes(minutes);
			this.render(this.#list);
			if (minutes == OTHER) input("custom").focus();
		});
		return choice;
	}

	#setMinutes(minutes: number): void {
		if (this.#list) this.#send({ type: "minutes", list: this.#list.name, minutes });
	}

	render(list: ListStatus | undefined): void {
		if (list?.name != this.#list?.name) this.#isTyping = false;
		this.#list = list;
		element("updates").hidden = !list;
		if (!list) return;
		setText("updates-list", `“${list.title}”`);

		const isOther = this.#isTyping || !PRESETS.includes(list.minutes);
		for (const choice of element("minutes").children as HTMLCollectionOf<HTMLElement>) {
			const isChosen = Number(choice.dataset.minutes) == (isOther ? OTHER : list.minutes);
			choice.setAttribute("aria-checked", `${isChosen}`);
		}
		element("custom-field").hidden = !isOther;
		if (document.activeElement != input("custom")) input("custom").value = list.minutes ? `${list.minutes}` : "";

		if (document.activeElement != input("limit")) input("limit").value = `${list.limit}`;

		setText("status", describe(list));
		setText("problem", list.problem ?? "");
		element("log-box").hidden = !list.log;
		setText("log", list.log ?? "");
		button("update").disabled = !list.ready || list.running;
	}
}
