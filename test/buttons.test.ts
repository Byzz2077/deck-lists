import assert from "node:assert/strict";
import { test } from "node:test";

import { type Button, entryFor, parseContext, SHOW, UPDATE } from "../src/plugin/buttons.ts";
import type { ButtonSettings } from "../src/shared/settings.ts";

const button = (page: string, position: number, settings: ButtonSettings = {}, device = "d", action = SHOW): Button => ({
	...parseContext(`${device}.${page}.Keypad.${position}.0`)!,
	action,
	settings: { list: "forum", ...settings },
});
const entries = ["a", "b", "c", "d", "e"].map((id) => ({ id, title: id.toUpperCase() }));
const shown = (buttons: Button[], pages = ["Forum", "Other"]) => buttons.map((one) => entryFor(one, buttons, entries, pages)?.id);

test("Contexts are split, also for pages in folders and with dots", () => {
	assert.deepEqual(parseContext("sd-1.Games/Page 2.Keypad.7.0"), {
		context: "sd-1.Games/Page 2.Keypad.7.0",
		device: "sd-1",
		page: "Games/Page 2",
		controller: "Keypad",
		position: 7,
	});
	assert.equal(parseContext("sd-1.v1.5.Keypad.0.0")?.page, "v1.5");
	assert.equal(parseContext("nonsense"), undefined);
});

test("Automatic buttons fill up in reading order, whatever order they appear in", () => {
	assert.deepEqual(shown([button("Forum", 3), button("Forum", 0), button("Forum", 1)]), ["c", "a", "b"]);
});

test("They go on with the next page, in the order of the pages", () => {
	const buttons = [button("C", 0), button("A", 0), button("B", 1), button("B", 0)];
	assert.deepEqual(shown(buttons, ["B", "C", "A"]), ["c", "d", "b", "a"]);
});

test("Pages that were not saved yet come last, and numbers in them are in order", () => {
	const buttons = [button("New 10", 0), button("New 2", 0), button("Forum", 0)];
	assert.deepEqual(shown(buttons), ["c", "b", "a"]);
});

test("Entries that a button shows by name are skipped, also if that is on another page", () => {
	assert.deepEqual(shown([button("Forum", 0), button("Forum", 1), button("Other", 0, { show: "entry", entry: "a" })]), ["b", "c", "a"]);
});

test("Totals, other lists, other devices and update buttons do not take an entry", () => {
	const buttons = [
		button("Forum", 0, { show: "total" }),
		button("Forum", 1, { list: "server" }),
		button("Forum", 2, {}, "other"),
		button("Forum", 3, {}, "d", UPDATE),
		button("Forum", 4),
	];
	assert.equal(entryFor(buttons[4]!, buttons, entries, [])?.id, "a");
	assert.equal(entryFor(buttons[0]!, buttons, entries, []), undefined);
	assert.equal(entryFor(buttons[2]!, buttons, entries, [])?.id, "a");
});

test("Buttons without an entry left stay empty", () => {
	assert.deepEqual(shown(Array.from({ length: 7 }, (_, index) => button("Forum", index))), ["a", "b", "c", "d", "e", undefined, undefined]);
	assert.equal(entryFor(button("Forum", 0, { show: "entry", entry: "gone" }), [], entries, []), undefined);
});

test("A draft that is tried does not count together with the page it stands in for", () => {
	const buttons = [button("Forum", 0), button("Forum", 1), button("~draft-1/1", 0), button("~draft-1/1", 1)];
	assert.deepEqual(shown(buttons), ["a", "b", "a", "b"]);
});
