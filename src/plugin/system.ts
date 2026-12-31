/** Everything that depends on the operating system. */

import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const windows = process.platform == "win32";

export interface System {
	/** The folder of the user's documents. */
	documents: string;
	/** The OpenDeck app that this plugin belongs to, if it was found. */
	app?: string;
}

/** Windows knows where Documents really is, which can be OneDrive, and which process has started this one. */
const WINDOWS_SCRIPT = [
	"$ErrorActionPreference='SilentlyContinue'",
	"[Console]::OutputEncoding=[Text.Encoding]::UTF8",
	"$id=PROCESS_ID;$app=''",
	"for($i=0;$i -lt 8 -and $id;$i++){$p=Get-CimInstance Win32_Process -Filter ('ProcessId='+$id);if(-not $p){break};if($p.Name -like '*opendeck*'){$app=$p.ExecutablePath;break};$id=$p.ParentProcessId}",
	"ConvertTo-Json -Compress @{documents=[Environment]::GetFolderPath('MyDocuments');app=$app}",
].join(";");

async function findLinuxApp(): Promise<string | undefined> {
	let id = process.ppid;
	for (let i = 0; i < 8 && id > 1; i++) {
		const path = await readlink(`/proc/${id}/exe`);
		if (/opendeck/i.test(basename(path))) return path;
		// The name in brackets can contain anything, so only what follows it is split.
		const stat = await readFile(`/proc/${id}/stat`, "utf8");
		id = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
	}
	return undefined;
}

export async function inspectSystem(): Promise<System> {
	const system: System = { documents: join(homedir(), "Documents") };
	try {
		if (windows) {
			const { stdout } = await run(
				"powershell.exe",
				["-NoProfile", "-NonInteractive", "-Command", WINDOWS_SCRIPT.replace("PROCESS_ID", `${process.ppid}`)],
				{ windowsHide: true, timeout: 20_000 },
			);
			const { documents, app } = JSON.parse(stdout.replace(/^\uFEFF/, ""));
			if (documents) system.documents = documents;
			if (app) system.app = app;
		} else if (process.platform == "linux") {
			const app = await findLinuxApp();
			if (app) system.app = app;
			// It answers with the home folder if there is no such folder, and not every system has it.
			const documents = await run("xdg-user-dir", ["DOCUMENTS"]).then(
				({ stdout }) => stdout.trim(),
				() => "",
			);
			if (documents && documents != homedir()) system.documents = documents;
		} else {
			const app = (await run("ps", ["-o", "comm=", "-p", `${process.ppid}`])).stdout.trim();
			if (/opendeck/i.test(basename(app))) system.app = app;
		}
	} catch (error) {
		console.error("Could not find out everything about this system:", error);
	}
	return system;
}

/** Where the plugin keeps what it knows. Its own folder is replaced by updates. */
export function dataFolder(): string {
	if (windows) return join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "deck-lists");
	if (process.platform == "darwin") return join(homedir(), "Library", "Application Support", "deck-lists");
	return join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "deck-lists");
}

/** The project's own Python if there is one, as that has the packages that the script needs. */
export function findPython(folder: string): string {
	const own = windows ? join(folder, ".venv", "Scripts", "python.exe") : join(folder, ".venv", "bin", "python");
	return existsSync(own) ? own : windows ? "python" : "python3";
}

export function openFolder(folder: string): void {
	const command = windows ? "explorer.exe" : process.platform == "darwin" ? "open" : "xdg-open";
	spawn(command, [folder], { detached: true, stdio: "ignore" })
		.on("error", (error) => console.error("Could not open the folder:", error))
		.unref();
}

/**
 * Opens a page. Plugins cannot do that by themselves, but OpenDeck takes such messages from its command line. The new process
 * hands it over to the one that is running, and ends.
 */
export async function openPage(app: string, device: string, profile: string): Promise<void> {
	await run(app, ["--process-message", JSON.stringify({ event: "switchProfile", device, profile })], {
		windowsHide: true,
		timeout: 15_000,
	});
}
