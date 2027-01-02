import assert from "node:assert/strict";
import { test } from "node:test";

import { contrast, dotBox, dotLabel, draw, drawOverlay, hasDot, SIZE, tileHue, toDataUrl, wrapTitle } from "../src/shared/draw.ts";
import { DEFAULT_DOT, readDot, readLimit } from "../src/shared/settings.ts";

const face = { title: "GPU thread", hue: 0, dot: DEFAULT_DOT };

test("The dot stays inside of the button, wherever it is put and however long its text is", () => {
	for (const size of [20, 44, 72]) {
		for (const x of [0, 0.5, 1]) {
			for (const y of [0, 0.5, 1]) {
				for (const label of ["", "3", "999+", "12345678"]) {
					const box = dotBox(label, { ...DEFAULT_DOT, x, y, size });
					assert.ok(box.x - box.width / 2 >= 3.9 && box.x + box.width / 2 <= SIZE - 3.9);
					assert.ok(box.y - box.height / 2 >= 3.9 && box.y + box.height / 2 <= SIZE - 3.9);
				}
			}
		}
	}
});

test("The dot shows a text, a number or nothing", () => {
	assert.equal(dotLabel({ count: 5 }, DEFAULT_DOT), "5");
	assert.equal(dotLabel({ count: 1234 }, DEFAULT_DOT), "999+");
	assert.equal(dotLabel({ count: 5, text: "63 %" }, DEFAULT_DOT), "63 %");
	assert.equal(dotLabel({ count: 5 }, { ...DEFAULT_DOT, number: false }), "");
	assert.ok(hasDot({ color: "green" }));
	assert.ok(!hasDot({ count: 0, color: "green" }));
	assert.ok(!hasDot({}));
});

test("Numbers stay readable on every colour", () => {
	assert.equal(contrast("#ffffff"), "#16151a");
	assert.equal(contrast("#ffc83d"), "#16151a");
	assert.equal(contrast("#1a1a80"), "#ffffff");
	assert.equal(contrast("#ff453a"), "#ffffff");
});

test("Titles are split into at most two lines", () => {
	assert.equal(wrapTitle("Test 1"), "Test 1");
	assert.equal(wrapTitle("Patch notes for everyone"), "Patch notes\nfor everyone");
	assert.equal(wrapTitle("Donaudampfschifffahrt"), "Donaudampfs…");
	assert.equal(wrapTitle("A very long title that goes on"), "A very long\ntitle that…");
});

test("Every entry has its own colour, which stays when others are added", () => {
	const ids = ["gpu", "mods", "patch", "cap", "srv", "vid", "a", "b", "c", "d", "e", "f"];
	const hues = ids.map((id) => tileHue(id, ids));
	assert.equal(new Set(hues).size, 12);
	assert.deepEqual(
		ids.slice(0, 4).map((id) => tileHue(id, ids.slice(0, 4))),
		hues.slice(0, 4),
	);
	assert.ok(tileHue("one too many", [...ids, "one too many"]) >= 0);
});

test("The overlay only has what must be seen on top of any picture", () => {
	const picture = "data:image/png;base64,AAAA";
	assert.equal(drawOverlay({ ...face, picture, count: 0, faded: true }), undefined);
	const overlay = drawOverlay({ ...face, picture, count: 3, warning: "Captcha" })!;
	assert.match(overlay, />3<.*<\/svg>$/);
	assert.match(overlay, />Captcha</);
	assert.ok(!overlay.includes(picture) && !overlay.includes(`height="${SIZE}" fill`));
});

test("Text from a list cannot break out of the picture", () => {
	const svg = draw({ ...face, title: "<", text: '"><script>', warning: "a & b\u0000", picture: 'x"/><script>' });
	assert.ok(!svg.includes("<script"));
	assert.ok(!svg.includes("\u0000"));
	assert.ok(svg.includes("a &#38; b"));
	assert.match(toDataUrl(draw({ ...face, title: "Ä日本" })), /^data:image\/svg\+xml;base64,[A-Za-z0-9+/=]+$/);
});

test("Settings of the dot that make no sense are corrected", () => {
	assert.equal(readDot(undefined), undefined);
	assert.deepEqual(readDot({ x: 5, y: NaN, size: 1, color: "url(x)", number: undefined }), { ...DEFAULT_DOT, x: 1, size: 20 });
});

test("The time after which a script is stopped stays within its limits", () => {
	assert.deepEqual([undefined, "5", 0, 20, 1e9].map(readLimit), [2, 2, 1, 20, 120]);
});
