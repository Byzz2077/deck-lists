import assert from "node:assert/strict";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { SHOW, UPDATE } from "../src/plugin/buttons.ts";
import { arrangePages, parseConfig, Profiles } from "../src/plugin/profiles.ts";
import { temporary } from "./helpers.ts";

const arrange = (ids: string[], config?: unknown) => arrangePages(ids, parseConfig(config));
const names = (ids: string[], config?: unknown) => arrange(ids, config).map(({ name }) => name);
const key = (position: number, uuid: string, settings = {}) => ({ context: `Keypad.${position}.0`, action: { uuid }, settings });
const page = (...keys: unknown[]) => JSON.stringify({ keys });

test("Without names, pages are called like their files, and sorted as people do", () => {
	assert.deepEqual(names(["Forum_Page_10", "forum_Page_2", "Work/mail", "Default", "Forum"]), [
		"Default",
		"Forum",
		"Forum Page 2",
		"Forum Page 10",
		"Work/Mail",
	]);
});

test("Connected pages have the name of their profile, and a title or their place", () => {
	const config = {
		page_sets: [{ name: "Clips", folder: "", pages: ["GIFs 2", "GIFs 1", "gone", "GIFs 3"] }],
		names: { "GIFs 2": "", "GIFs 1": "Cats", "GIFs 3": "" },
	};
	assert.deepEqual(arrange(["GIFs 1", "GIFs 2", "GIFs 3"], config), [
		{ id: "GIFs 2", name: "Clips" },
		{ id: "GIFs 1", name: "Clips, Cats" },
		{ id: "GIFs 3", name: "Clips 3" },
	]);
});

test("A profile with one page can have a name of its own, also in a folder", () => {
	assert.deepEqual(arrange(["A", "B"], { names: { A: "Work/Mail", B: "Apps" } }), [
		{ id: "B", name: "Apps" },
		{ id: "A", name: "Work/Mail" },
	]);
});

test("Pages that were connected before they had names do not show their old numbers", () => {
	const sets = [
		{ name: "GIFs", pages: ["GIFs 2", "GIFs_1", "Cats"] },
		{ name: "Mail", pages: ["Work/Mail", "Work/Mail_Page_7"] },
	];
	assert.deepEqual(names(["GIFs_1", "GIFs 2", "Cats", "Work/Mail", "Work/Mail_Page_7"], { page_sets: sets }), [
		"GIFs",
		"GIFs 2",
		"GIFs, Cats",
		"Work/Mail",
		"Work/Mail 2",
	]);
});

test("Damaged settings are skipped", () => {
	const sets = [{ name: "damaged" }, null, { name: "A", pages: [] }, { name: "B", pages: ["b", 1] }];
	assert.deepEqual(parseConfig({ page_sets: sets, names: { a: 1, b: "B" } }), {
		sets: [{ name: "B", folder: "", pages: ["b"] }],
		names: { b: "B" },
	});
	assert.deepEqual(parseConfig("nonsense"), { sets: [], names: {} });
});

test("Saved pages are read with their buttons, and files that are not pages are skipped", async () => {
	const folder = temporary();
	mkdirSync(join(folder, "d", "Games"), { recursive: true });
	mkdirSync(join(folder, "d", "~draft-1"));
	writeFileSync(join(folder, "d", "Forum.json"), page(null, key(1, SHOW, { list: "forum" }), key(2, UPDATE), key(3, "other")));
	writeFileSync(join(folder, "d", "Games", "One.json"), page(key(0, SHOW)));
	writeFileSync(join(folder, "d", "~draft-1", "1.json"), page(key(0, SHOW)));
	writeFileSync(join(folder, "d", "notes.txt"), "");
	const profiles = new Profiles(folder);
	assert.equal(await profiles.read("unknown"), false);
	assert.equal(profiles.isKnown("unknown"), false);
	assert.equal(await profiles.read("d"), true);
	assert.deepEqual(
		profiles.pages("d").map(({ id }) => id),
		["Forum", "Games/One"],
	);
	assert.deepEqual(profiles.find("d", "Forum")!.buttons, [
		{
			context: "d.Forum.Keypad.1.0",
			device: "d",
			page: "Forum",
			controller: "Keypad",
			position: 1,
			action: SHOW,
			settings: { list: "forum" },
		},
	]);
});

test("Changes are noticed, and a file that is just being written keeps its contents", async () => {
	const folder = temporary();
	mkdirSync(join(folder, "d"));
	const forum = join(folder, "d", "Forum.json");
	writeFileSync(forum, page(key(0, SHOW)));
	const profiles = new Profiles(folder);
	const buttons = () => profiles.find("d", "Forum")?.buttons.length;
	assert.equal(await profiles.readAll(), false, "no device is known yet");
	await profiles.read("d");
	assert.equal(await profiles.readAll(), false);

	writeFileSync(forum, '{ "keys": [');
	assert.equal(await profiles.readAll(), false);
	assert.equal(buttons(), 1);
	// OpenDeck moves the old version away before the new one takes its place.
	renameSync(forum, `${forum}.bak`);
	assert.equal(await profiles.readAll(), false);
	assert.equal(buttons(), 1);
	rmSync(`${forum}.bak`);
	writeFileSync(forum, page(key(0, SHOW), key(1, SHOW)));
	assert.equal(await profiles.readAll(), true);
	assert.equal(buttons(), 2);

	writeFileSync(join(folder, "d.json"), JSON.stringify({ names: { Forum: "News" } }));
	assert.equal(await profiles.readAll(), true);
	assert.equal(profiles.find("d", "News")?.id, "Forum");

	writeFileSync(join(folder, "d", "Other.json"), page());
	rmSync(forum);
	assert.equal(await profiles.readAll(), true);
	assert.deepEqual(
		profiles.pages("d").map(({ id }) => id),
		["Other"],
	);
});
