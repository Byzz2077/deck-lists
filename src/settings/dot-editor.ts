/** The preview of the button, in which the dot can be moved, and the controls for how it looks. */

import { dotBox, dotLabel, draw, type Face, hasDot, SIZE, wrapTitle } from "../shared/draw.ts";
import { DEFAULT_DOT, DOT_SIZE, type DotStyle } from "../shared/settings.ts";
import { element, input, setText } from "./dom.ts";

const limit = (value: number) => Math.min(1, Math.max(0, value));

/** Corners and the middle of the sides are where most people want it. */
function snap(value: number): number {
	for (const line of [DEFAULT_DOT.y, 0.5, DEFAULT_DOT.x]) if (Math.abs(value - line) < 0.045) return line;
	return Math.round(value * 1000) / 1000;
}

export class DotEditor {
	#face: Face = { title: "", dot: DEFAULT_DOT };
	/** The dot while it is being changed, as answers of the plugin can still be about the previous one. */
	#editing: DotStyle | undefined;
	#save: (dot: DotStyle) => void;

	constructor(save: (dot: DotStyle) => void) {
		this.#save = save;
		input("size").min = `${DOT_SIZE.min}`;
		input("size").max = `${DOT_SIZE.max}`;
		const controls: [HTMLInputElement, () => Partial<DotStyle>][] = [
			[input("size"), () => ({ size: Number(input("size").value) })],
			[input("color"), () => ({ color: input("color").value })],
			[input("number"), () => ({ number: input("number").checked })],
		];
		for (const [control, read] of controls) {
			control.addEventListener("input", () => this.#edit(read()));
			control.addEventListener("change", () => this.#finish(read()));
		}
		element("reset").addEventListener("click", () => this.#finish(DEFAULT_DOT));
		this.#makeDraggable();
	}

	/** Shows what is on the button right now. */
	render(face: Face): void {
		this.#face = face;
		this.#render();
	}

	/** Shows a change right away. It is only saved once the user is done with it. */
	#edit(values: Partial<DotStyle>): void {
		this.#editing = { ...this.#dot, ...values };
		this.#render();
	}

	#finish(values: Partial<DotStyle>): void {
		const dot = { ...this.#dot, ...values };
		this.#editing = undefined;
		this.#face = { ...this.#face, dot };
		this.#render();
		this.#save(dot);
	}

	get #dot(): DotStyle {
		return this.#editing ?? this.#face.dot;
	}

	/** The dot gets an example number if there is nothing new right now, as it could not be moved otherwise. */
	get #preview(): Face {
		const face = { ...this.#face, dot: this.#dot };
		return hasDot(face) ? face : { ...face, count: 3, faded: false };
	}

	#render(): void {
		const face = this.#preview;
		element("picture").innerHTML = draw(face);
		setText("title", wrapTitle(face.title));
		const { x, y, width, height } = dotBox(dotLabel(face, face.dot), face.dot);
		const percent = (value: number) => `${(value / SIZE) * 100}%`;
		const handle = element("handle");
		Object.assign(handle.style, {
			left: percent(x - width / 2),
			top: percent(y - height / 2),
			width: percent(width),
			height: percent(height),
		});
		handle.setAttribute("aria-valuetext", `${Math.round(face.dot.x * 100)}% from the left, ${Math.round(face.dot.y * 100)}% from the top`);
		setText("hint", hasDot(this.#face) ? "Drag the dot to where you want it." : "Drag the dot. The 3 is only an example.");

		input("size").value = `${face.dot.size}`;
		input("color").value = face.dot.color;
		input("number").checked = face.dot.number;
	}

	/** Where the dot is drawn, from 0 to 1. */
	#centre(): { x: number; y: number } {
		const { x, y } = dotBox(dotLabel(this.#preview, this.#dot), this.#dot);
		return { x: x / SIZE, y: y / SIZE };
	}

	#makeDraggable(): void {
		const handle = element("handle");
		/** Where the dot was grabbed, from its centre. */
		let grabbed: { x: number; y: number } | undefined;
		const position = (event: PointerEvent) => {
			const { left, top, width, height } = element("picture").getBoundingClientRect();
			return { x: (event.clientX - left) / width, y: (event.clientY - top) / height };
		};
		const moved = (event: PointerEvent, from: { x: number; y: number }) => {
			const { x, y } = position(event);
			return { x: snap(limit(x - from.x)), y: snap(limit(y - from.y)) };
		};
		const stop = () => {
			grabbed = undefined;
			handle.classList.remove("dragging");
		};
		handle.addEventListener("pointerdown", (event) => {
			event.preventDefault();
			handle.setPointerCapture(event.pointerId);
			handle.classList.add("dragging");
			const [start, centre] = [position(event), this.#centre()];
			grabbed = { x: start.x - centre.x, y: start.y - centre.y };
		});
		handle.addEventListener("pointermove", (event) => {
			if (grabbed) this.#edit(moved(event, grabbed));
		});
		handle.addEventListener("pointerup", (event) => {
			if (!grabbed) return;
			const values = moved(event, grabbed);
			stop();
			this.#finish(values);
		});
		handle.addEventListener("pointercancel", () => {
			stop();
			this.#editing = undefined;
			this.#render();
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
			const { x, y } = this.#centre();
			this.#finish({ x: limit(x + by[0]), y: limit(y + by[1]) });
		});
	}
}
