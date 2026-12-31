/** Builds the plugin into dist/, as a folder and as a file that can be installed. */

import { execFileSync } from "node:child_process";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { build } from "esbuild";

const ID = "com.byzz2077.deck-lists";
const folder = `dist/${ID}.sdPlugin`;

rmSync("dist", { recursive: true, force: true });
cpSync("assets", folder, { recursive: true });
cpSync("LICENSE", `${folder}/LICENSE`);
for (const file of ["settings.html", "settings.css"]) cpSync(`src/settings/${file}`, `${folder}/${file}`);
// Otherwise, Node.js would not know that plugin.js is a module.
writeFileSync(`${folder}/package.json`, '{ "type": "module" }\n');

const options = { bundle: true, legalComments: "eof", logLevel: "warning" };
await build({
	...options,
	entryPoints: ["src/plugin/main.ts"],
	outfile: `${folder}/plugin.js`,
	platform: "node",
	target: "node20",
	format: "esm",
	banner: { js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);' },
});
await build({ ...options, entryPoints: ["src/settings/settings.ts"], outfile: `${folder}/settings.js`, target: "es2022", format: "iife" });

const { Version } = JSON.parse(readFileSync("assets/manifest.json", "utf8"));
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
if (Version != version) throw new Error(`manifest.json has version ${Version}, but package.json has ${version}`);

if (process.argv.includes("--package")) {
	const file = `${ID}.streamDeckPlugin`;
	if (process.platform == "win32") execFileSync("tar", ["-a", "-c", "-f", `${file}.zip`, `${ID}.sdPlugin`], { cwd: "dist" });
	else execFileSync("zip", ["-qr", file, `${ID}.sdPlugin`], { cwd: "dist" });
	console.log(`dist/${file}`);
}
