import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";

import { runScript } from "../src/plugin/runner.ts";
import { findPython, inspectSystem } from "../src/plugin/system.ts";
import { temporary } from "./helpers.ts";

const windows = process.platform == "win32";

test("The folder of the documents is found", async () => {
	const { documents, app } = await inspectSystem();
	assert.ok(isAbsolute(documents), documents);
	if (windows) assert.ok(existsSync(documents), documents);
	assert.equal(app, undefined, "OpenDeck is not running this test");
});

test(
	"The app that has started the plugin is found, also if there is another process in between",
	{ skip: process.platform == "darwin" },
	() => {
		const folder = join(realpathSync(temporary()), "Öpen Deck");
		mkdirSync(folder);
		// Node.js under another name takes the part of the app.
		const app = join(folder, windows ? "opendeck.exe" : "opendeck");
		copyFileSync(process.execPath, app);
		const plugin = join(folder, "plugin.mjs");
		const system = pathToFileURL(join(import.meta.dirname, "..", "src", "plugin", "system.ts")).href;
		writeFileSync(plugin, `import { inspectSystem } from ${JSON.stringify(system)}; console.log(JSON.stringify(await inspectSystem()));`);
		const start = (command: string, ...args: string[]) =>
			`process.stdout.write(require("node:child_process").execFileSync(${JSON.stringify(command)}, ${JSON.stringify(args)}))`;
		const between = start(process.execPath, "--no-warnings", plugin);
		const output = execFileSync(app, ["-e", start(process.execPath, "-e", between)], { encoding: "utf8", timeout: 60_000 });
		const found = JSON.parse(output).app;
		assert.equal(basename(found), basename(app));
		assert.equal(realpathSync(found), realpathSync(app));
	},
);

test("The project's own Python is used if there is one", () => {
	const folder = temporary();
	assert.equal(findPython(folder), windows ? "python" : "python3");
	const own = windows ? ["Scripts", "python.exe"] : ["bin", "python"];
	mkdirSync(join(folder, ".venv", own[0]!), { recursive: true });
	writeFileSync(join(folder, ".venv", ...own), "");
	assert.equal(findPython(folder), join(folder, ".venv", ...own));
});

test("Scripts can print any character, and run in folders with spaces and umlauts", async () => {
	const folder = join(temporary(), "Döner & Käse (neu)");
	mkdirSync(folder);
	writeFileSync(join(folder, "deck.py"), 'import sys\nprint("äöü 日本 🎉", sys.argv[1:])\nprint("Fehler: ß", file=sys.stderr)\n');
	const result = await runScript(findPython(folder), ["deck.py", "--pressed", 'a "b" & c'], folder, 20_000);
	assert.equal(result.output.trim(), `äöü 日本 🎉 ['--pressed', 'a "b" & c']`);
	assert.deepEqual([result.log, result.code], ["Fehler: ß", 0]);
});
