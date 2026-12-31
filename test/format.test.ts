import assert from "node:assert/strict";
import { test } from "node:test";

import { FormatError, parseOutput } from "../src/shared/format.ts";

const items = (...entries: unknown[]) => JSON.stringify({ items: entries });
const refused = (output: string, message: RegExp) =>
	assert.throws(
		() => parseOutput(output),
		(error) => error instanceof FormatError && message.test(error.message),
	);

test("The list is the last line, and messages before it are ignored", () => {
	const list = parseOutput(`Checking…\r\n{"not": "the list"}\r\n${items({ id: "a", title: "A", count: 2 })}\r\n\r\n`);
	assert.deepEqual(list, { notifyPress: false, items: [{ id: "a", title: "A", count: 2 }] });
});

test("A list can be spread over several lines if nothing else was printed", () => {
	assert.equal(parseOutput(JSON.stringify({ items: [{ id: "a", title: "A" }] }, null, 2)).items?.length, 1);
});

test("All fields are read, and unknown ones are ignored", () => {
	const entry = {
		id: "a",
		title: "A",
		count: 0,
		text: "63 %",
		color: "Green",
		url: "https://example.com",
		image: "a.png",
		error: "Captcha",
	};
	assert.deepEqual(
		parseOutput(JSON.stringify({ version: 1, title: "T", image: "t.png", notify_press: true, new: 1, items: [{ ...entry, more: [] }] })),
		{ notifyPress: true, title: "T", image: "t.png", items: [{ ...entry, color: "green" }] },
	);
});

test("Only id and title are needed, and empty fields count as missing", () => {
	assert.deepEqual(parseOutput(items({ id: 7, title: "A", count: null, text: "", url: " ", error: null })).items, [
		{ id: "7", title: "A" },
	]);
	assert.deepEqual(parseOutput(items()).items, []);
});

test("A list can report that nothing could be checked", () => {
	assert.deepEqual(parseOutput('{"error": "No internet"}'), { notifyPress: false, error: "No internet" });
});

test("Mistakes are explained", () => {
	refused("", /did not print anything/);
	refused("Done!", /not a list: Done!/);
	refused("[]", /has to be an object/);
	refused("{}", /no "items"/);
	refused('{"version": 2, "items": []}', /newer version of this plugin/);
	refused(items({ title: "A" }), /Entry 1 has no "id"/);
	refused(items({ id: "a", title: "A" }, { id: "b" }), /"b" has no "title"/);
	refused(items({ id: "a", title: "A" }, { id: "a", title: "B" }), /"a" appears twice/);
	refused(items({ id: "a", title: "A", count: "2" }), /"count" of "a" has to be a whole number/);
	refused(items({ id: "a", title: "A", count: -1 }), /not negative/);
	refused(items({ id: "a", title: "A", color: "pink" }), /"color" of "a"/);
	refused(items({ id: "a", title: "A", color: "constructor" }), /"color" of "a"/);
});

test("Links can only be websites, never something that runs on the computer", () => {
	for (const url of ["file:///C:/Windows/System32/calc.exe", "javascript:alert(1)", "C:\\calc.exe", "steam://run/1", "calc.exe"]) {
		refused(items({ id: "a", title: "A", url }), /has to start with http/);
	}
});
