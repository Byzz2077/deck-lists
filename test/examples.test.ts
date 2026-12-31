import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { runScript } from "../src/plugin/runner.ts";
import { findPython } from "../src/plugin/system.ts";
import { parseOutput } from "../src/shared/format.ts";

const run = async (name: string) => {
	const folder = join(import.meta.dirname, "..", "examples", name);
	const result = await runScript(findPython(folder), ["deck.py"], folder, 60_000);
	return parseOutput(result.output || result.log);
};

test("The minimal example prints a valid list", async () => {
	assert.equal((await run("minimal")).items!.length, 3);
});

test("The builds example prints a valid list, whether GitHub can be reached or not", async () => {
	const list = await run("github-builds");
	assert.equal(list.title, "Builds");
	assert.ok(list.error || list.items!.length > 0);
});
