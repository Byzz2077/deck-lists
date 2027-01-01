import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { type Button, entryFor, parseContext, readPages, readPageSets, SHOW, UPDATE } from "../src/plugin/buttons.ts";
import type { ButtonSettings } from "../src/shared/settings.ts";

const button = (page: string, position: number, settings: ButtonSettings = {}, device = "d", action = SHOW): Button => ({
	...parseContext(`${device}.${page}.Keypad.${position}.0`)!,
	action,
	settings: { list: "forum", ...settings },
});
const entries = ["a", "b", "c", "d", "e"].map((id) => ({ id, title: id.toUpperCase() }));
const shown = (buttons: Button[]) => buttons.map((one) => entryFor(one, buttons, entries)?.id);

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

test("They go on with the next page, and numbers in names are in order", () => {
	assert.deepEqual(shown([button("Forum_Page_10", 0), button("Forum_Page_2", 0), button("Forum", 0), button("Forum", 1)]), [
		"d",
		"c",
		"a",
		"b",
	]);
});

test("Connected pages are in the order that was chosen in OpenDeck", () => {
	const buttons = [button("A", 0), button("B", 0), button("C", 0), button("D", 0), button("Work/E", 0)];
	const order = (sets: string[][]) => buttons.map((one) => entryFor(one, buttons, entries, sets)?.id).join("");
	assert.equal(order([]), "abcde");
	assert.equal(order([["B", "A", "gone"]]), "bacde");
	assert.equal(order([["C", "Work/E", "A"]]), "dabec");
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
	assert.equal(entryFor(buttons[4]!, buttons, entries)?.id, "a");
	assert.equal(entryFor(buttons[0]!, buttons, entries), undefined);
	assert.equal(entryFor(buttons[2]!, buttons, entries)?.id, "a");
});

test("Buttons without an entry left stay empty", () => {
	assert.deepEqual(shown(Array.from({ length: 7 }, (_, index) => button("Forum", index))), ["a", "b", "c", "d", "e", undefined, undefined]);
	assert.equal(entryFor(button("Forum", 0, { show: "entry", entry: "gone" }), [], entries), undefined);
});

test("A draft that is tried does not count together with the page it stands in for", () => {
	const buttons = [button("Forum", 0), button("Forum", 1), button("~draft-1/1", 0), button("~draft-1/1", 1)];
	assert.deepEqual(shown(buttons), ["a", "b", "a", "b"]);
});

test("Saved pages are read, and files that are not pages are skipped", async () => {
	const folder = mkdtempSync(join(tmpdir(), "deck-lists-"));
	mkdirSync(join(folder, "d", "Games"), { recursive: true });
	mkdirSync(join(folder, "d", "~draft-1"));
	const key = (position: number, uuid: string, settings = {}) => ({ context: `Keypad.${position}.0`, action: { uuid }, settings });
	const page = (...keys: unknown[]) => JSON.stringify({ keys });
	writeFileSync(join(folder, "d", "Forum.json"), page(null, key(1, SHOW, { list: "forum" }), key(2, UPDATE), key(3, "other")));
	writeFileSync(join(folder, "d", "Games", "One.json"), page(key(0, SHOW)));
	writeFileSync(join(folder, "d", "~draft-1", "1.json"), page(key(0, SHOW)));
	writeFileSync(join(folder, "d", "Broken.json"), "{");
	const pages = await readPages(folder, "d");
	assert.deepEqual([...pages!.keys()], ["Forum", "Games/One"]);
	assert.deepEqual(pages!.get("Forum"), [button("Forum", 1)]);
	assert.equal(await readPages(folder, "unknown"), undefined);
});

test("Connected pages are read, and older versions of OpenDeck do not have any", async () => {
	const folder = mkdtempSync(join(tmpdir(), "deck-lists-"));
	const save = (device: string, config: unknown) => writeFileSync(join(folder, `${device}.json`), JSON.stringify(config));
	save("new", { selected_profile: "A", page_sets: [{ name: "Forum", pages: ["A", "B"] }, { name: "damaged" }, null] });
	save("old", { selected_profile: "A" });
	assert.deepEqual(await readPageSets(folder, "new"), [["A", "B"]]);
	assert.deepEqual(await readPageSets(folder, "old"), []);
	assert.equal(await readPageSets(folder, "unknown"), undefined);
});
