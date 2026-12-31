import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function until<T>(description: string, check: () => T, timeout = 10_000): Promise<NonNullable<T>> {
	const end = Date.now() + timeout;
	while (Date.now() < end) {
		const result = check();
		if (result) return result;
		await sleep(20);
	}
	throw new Error(`Timed out waiting until ${description}`);
}

/**
 * Behaves like a forum script. What it finds is in posts.json, and "mode" makes it fail in different ways. Every start is
 * written down, so that tests can count them.
 */
const SCRIPT = `
import json, os, subprocess, sys, time
from pathlib import Path

here = Path(__file__).parent
with open(here / "runs.txt", "a") as file:
    file.write(" ".join(["run", *sys.argv[1:]]) + "\\n")
state = json.loads((here / "posts.json").read_text(encoding="utf-8"))
mode = state.get("mode")
print("Checking äöü 日本…")
if len(sys.argv) > 1:
    if mode == "deaf": raise RuntimeError("cannot be told")
    for item in state["items"]:
        if item["id"] == sys.argv[2]: item["count"] = 0
    (here / "posts.json").write_text(json.dumps(state), encoding="utf-8")
else:
    time.sleep(state.get("delay", 0))
    if mode == "crash": raise RuntimeError("the forum is on fire")
    if mode == "endless":
        child = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"])
        (here / "child.txt").write_text(str(child.pid))
        time.sleep(60)
    if mode == "nonsense": print("finished"); sys.exit()
    if mode == "captcha":
        for item in state["items"]: item["error"] = "Captcha"
print(json.dumps({"notify_press": True, "items": state["items"]}))
if mode == "exit": sys.exit(1)
`;

export class FakeProject {
	readonly folder: string;

	constructor(scripts: string, name = "forum", script = SCRIPT) {
		this.folder = join(scripts, name);
		mkdirSync(this.folder, { recursive: true });
		writeFileSync(join(this.folder, "deck.py"), script);
		writeFileSync(join(this.folder, "runs.txt"), "");
		this.set({
			items: [
				{ id: "gpu", title: "GPU thread", count: 2, url: "https://example.com/gpu" },
				{ id: "mods", title: "Mods & maps", count: 0 },
			],
		});
	}

	set(state: object): void {
		writeFileSync(join(this.folder, "posts.json"), JSON.stringify(state));
	}

	get state() {
		return JSON.parse(readFileSync(join(this.folder, "posts.json"), "utf8"));
	}

	change(values: object): void {
		this.set({ ...this.state, ...values });
	}

	get runs(): string[] {
		// Python writes the line endings of the system.
		return readFileSync(join(this.folder, "runs.txt"), "utf8").split(/\r?\n/).filter(Boolean);
	}
}

export const temporary = () => mkdtempSync(join(tmpdir(), "deck-lists-"));

/** Whether a process still does something. One that has ended can stay in the list of processes for a while. */
export function isRunning(id: number): boolean {
	try {
		process.kill(id, 0);
		if (process.platform == "win32") return true;
		return !/\) Z /.test(readFileSync(`/proc/${id}/stat`, "utf8"));
	} catch {
		return false;
	}
}
