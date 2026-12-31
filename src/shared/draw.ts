/** Draws buttons. The plugin and the preview in the settings both use this, so that they look the same. */

import { COLORS } from "./format.ts";
import type { DotStyle } from "./settings.ts";

export const SIZE = 144;

export interface Face {
	/** What stands on the button, unless the user has typed a title. */
	title: string;
	/** Colour of the tile that is drawn without a picture, from 0 to 359. Without it, the button stays empty. */
	hue?: number;
	/** A data URL. */
	picture?: string;
	symbol?: "update" | "list";
	count?: number;
	text?: string;
	color?: string;
	/** Nothing new, so the picture steps back. */
	faded?: boolean;
	/** A short reason why something could not be checked. */
	warning?: string;
	/** A short remark that is not a problem. */
	note?: string;
	dot: DotStyle;
}

const FONT = "Geist, 'Segoe UI', 'Helvetica Neue', 'Liberation Sans', Arial, sans-serif";

export const escapeXml = (text: string) =>
	text
		// Characters that are not allowed in XML at all would make the whole picture disappear.
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
		.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const number = (value: number) => `${Math.round(value * 100) / 100}`;

export function shorten(text: string, length: number): string {
	const characters = [...text];
	return characters.length > length
		? `${characters
				.slice(0, length - 1)
				.join("")
				.trimEnd()}…`
		: text;
}

/** Splits a title into at most two lines, as OpenDeck does not do that by itself. */
export function wrapTitle(title: string, width = 12): string {
	if ([...title].length <= width) return title;
	const words = title.split(/\s+/);
	let first = words.shift()!;
	while (words.length && [...`${first} ${words[0]}`].length <= width) first += ` ${words.shift()}`;
	return words.length ? `${shorten(first, width)}\n${shorten(words.join(" "), width)}` : shorten(first, width);
}

function resolveColor(color: string): string {
	const code = COLORS[color] ?? color;
	return code.length == 4 ? `#${[...code.slice(1)].map((digit) => digit + digit).join("")}` : code;
}

/** Black or white, whichever is easier to read. */
export function contrast(color: string): string {
	const [r, g, b] = [1, 3, 5].map((start) => {
		const value = parseInt(color.slice(start, start + 2), 16) / 255;
		return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.3 ? "#16151a" : "#ffffff";
}

export function dotLabel(face: Pick<Face, "count" | "text">, style: DotStyle): string {
	if (face.text) return shorten(face.text, 8);
	if (!face.count || !style.number) return "";
	return face.count > 999 ? "999+" : `${face.count}`;
}

/** Whether an entry has something to report. A colour alone is enough, but not if the number says that nothing is new. */
export const hasDot = ({ count, text, color }: Pick<Face, "count" | "text" | "color">) =>
	Boolean(count) || Boolean(text) || (color != undefined && count == undefined);

/** Where the dot is drawn. It always stays inside of the button. */
export function dotBox(label: string, style: DotStyle) {
	const height = style.size;
	const font = height * 0.64;
	const width = Math.min(SIZE - 8, Math.max(height, [...label].length * font * 0.6 + height * 0.5));
	const inside = (centre: number, length: number) => Math.min(SIZE - 4 - length / 2, Math.max(4 + length / 2, centre * SIZE));
	return { x: inside(style.x, width), y: inside(style.y, height), width, height, font };
}

function drawDot(face: Face): string {
	if (!hasDot(face)) return "";
	const color = resolveColor(face.color ?? face.dot.color);
	const label = dotLabel(face, face.dot);
	const { x, y, width, height, font } = dotBox(label, face.dot);
	return (
		`<rect x="${number(x - width / 2)}" y="${number(y - height / 2)}" width="${number(width)}" height="${number(height)}" ` +
		`rx="${number(height / 2)}" fill="${color}" stroke="#16151a" stroke-width="4"/>` +
		(label &&
			`<text x="${number(x)}" y="${number(y + font * 0.35)}" font-family="${FONT}" font-size="${number(font)}" font-weight="700" ` +
				`text-anchor="middle" fill="${contrast(color)}">${escapeXml(label)}</text>`)
	);
}

/** A strip across the button. It keeps clear of the dot, and of titles at the bottom. */
function drawStrip(text: string, warning: boolean, dot: DotStyle | undefined): string {
	const label = shorten(text, 14);
	const space = warning ? 100 : 128;
	const font = Math.min(20, space / ([...label].length * 0.58));
	const taken = dot ? dotBox("", dot) : undefined;
	const y0 = taken && taken.y + taken.height / 2 > 54 && taken.y - taken.height / 2 < 90 ? 8 : 56;
	const middle = y0 + 16;
	const color = warning ? "#ffd23f" : "#46424e";
	const symbol =
		warning &&
		`<path d="M20 ${y0 + 6}l11 19h-22z" fill="#16151a" stroke="#16151a" stroke-width="3" stroke-linejoin="round"/>` +
			`<path d="M20 ${y0 + 13}v5M20 ${y0 + 22}v.1" stroke="${color}" stroke-width="3" stroke-linecap="round"/>`;
	return (
		`<rect y="${y0}" width="${SIZE}" height="32" fill="${color}"/>${symbol || ""}` +
		`<text x="${warning ? 88 : SIZE / 2}" y="${number(middle + font * 0.35)}" font-family="${FONT}" font-size="${number(font)}" ` +
		`font-weight="700" text-anchor="middle" fill="${contrast(color)}">${escapeXml(label)}</text>`
	);
}

const HUES = 12;

/**
 * The colour of a tile, which only depends on the id. If an entry further up has the same colour, the next free one is taken, so
 * adding entries at the end never changes the others.
 */
export function tileHue(id: string, others: string[] = []): number {
	const preferred = (text: string) => {
		let hash = 2166136261;
		for (const character of text) hash = Math.imul(hash ^ character.codePointAt(0)!, 16777619) >>> 0;
		return hash % HUES;
	};
	const taken = new Set<number>();
	for (const other of [...others.slice(0, others.includes(id) ? others.indexOf(id) : others.length), id]) {
		if (taken.size == HUES) taken.clear();
		let hue = preferred(other);
		while (taken.has(hue)) hue = (hue + 5) % HUES;
		if (other == id) return hue * (360 / HUES);
		taken.add(hue);
	}
	return 0;
}

function drawPicture(face: Face): string {
	if (face.picture) {
		return `<image href="${escapeXml(face.picture)}" width="${SIZE}" height="${SIZE}" preserveAspectRatio="xMidYMid slice"/>`;
	}
	if (face.symbol == "update") {
		return (
			`<g fill="none" stroke="#7fe0b8" stroke-width="9" stroke-linecap="round" stroke-linejoin="round">` +
			`<path d="M98 50a32 32 0 1 0 6 20"/><path d="M101 28v24H77"/></g>`
		);
	}
	if (face.symbol == "list") {
		return `<path d="M44 40h.1M44 62h.1M44 84h.1M62 40h40M62 62h40M62 84h40" fill="none" stroke="#b9a7ff" stroke-width="9" stroke-linecap="round"/>`;
	}
	if (face.hue == undefined) return "";
	const letter = [...face.title].find((character) => /[\p{L}\p{N}]/u.test(character))?.toUpperCase() ?? "•";
	return (
		`<rect width="${SIZE}" height="${SIZE}" fill="hsl(${face.hue} 42% 34%)"/>` +
		`<text x="72" y="84" font-family="${FONT}" font-size="70" font-weight="700" text-anchor="middle" fill="#ffffff" fill-opacity="0.92">${escapeXml(letter)}</text>`
	);
}

const wrap = (content: string) =>
	`<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">${content}</svg>`;

/** Everything that has to be seen, whatever the picture is. */
function drawMarks(face: Face): string {
	const strip = face.warning ?? face.note;
	return (strip ? drawStrip(strip, face.warning != undefined, hasDot(face) ? face.dot : undefined) : "") + drawDot(face);
}

export function draw(face: Face): string {
	const picture = drawPicture(face);
	return wrap(
		`<rect width="${SIZE}" height="${SIZE}" fill="#16151a"/>` +
			(face.faded
				? `<filter id="grey"><feColorMatrix type="saturate" values="0"/></filter><g filter="url(#grey)" opacity="0.45">${picture}</g>`
				: picture) +
			drawMarks(face),
	);
}

/** Only what goes on top of a picture that was chosen in OpenDeck itself. Versions that do not know about it show the picture alone. */
export function drawOverlay(face: Face): string | undefined {
	const marks = drawMarks(face);
	return marks ? wrap(marks) : undefined;
}

export function toDataUrl(svg: string): string {
	let binary = "";
	for (const byte of new TextEncoder().encode(svg)) binary += String.fromCharCode(byte);
	return `data:image/svg+xml;base64,${btoa(binary)}`;
}
