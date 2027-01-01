import { type ChildProcess, spawn, spawnSync } from "node:child_process";

export interface Result {
	output: string;
	/** What the script has written about problems. */
	log: string;
	/** Missing if it was stopped or could not be started. */
	code?: number;
	timedOut?: boolean;
	/** Why it could not be started. */
	startError?: string;
}

const MAX_OUTPUT = 4 * 1024 * 1024;
const running = new Set<ChildProcess>();

/** Stops a script together with everything it has started. */
function stop(child: ChildProcess, wait = false): void {
	if (child.pid == undefined) return;
	if (process.platform == "win32") {
		const args = ["/pid", `${child.pid}`, "/T", "/F"];
		if (wait) spawnSync("taskkill", args, { windowsHide: true, stdio: "ignore", timeout: 5000 });
		else spawn("taskkill", args, { windowsHide: true, stdio: "ignore" }).on("error", () => child.kill());
		return;
	}
	try {
		process.kill(-child.pid, "SIGKILL");
	} catch {
		child.kill("SIGKILL");
	}
}

/** Stops every script before the plugin ends. Windows would otherwise end "taskkill" together with the plugin, before it is done. */
export function stopAll(): void {
	for (const child of running) stop(child, true);
}

const start = (command: string, args: string[], folder: string) =>
	spawn(command, args, {
		cwd: folder,
		windowsHide: true,
		// A group of its own, so that it can be stopped as a whole.
		detached: process.platform != "win32",
		stdio: ["ignore", "pipe", "pipe"],
		// Python would otherwise use an old code page on Windows, and fail to print many characters.
		env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1", PYTHONUNBUFFERED: "1" },
	});

/** Never fails. Whatever goes wrong is part of the result. */
export function runScript(command: string, args: string[], folder: string, timeout: number): Promise<Result> {
	return new Promise((resolve) => {
		let child: ReturnType<typeof start>;
		try {
			child = start(command, args, folder);
		} catch (error) {
			// Some arguments are refused right away, such as an id with a null character in it.
			resolve({ output: "", log: "", startError: (error as Error).message });
			return;
		}
		running.add(child);

		const collect = (stream: NodeJS.ReadableStream) => {
			let text = "";
			stream.setEncoding("utf8");
			// Only the end is needed, so a script that prints without end does not fill the memory.
			stream.on("data", (chunk: string) => (text = (text + chunk).slice(-MAX_OUTPUT)));
			return () => text;
		};
		const output = collect(child.stdout);
		const log = collect(child.stderr);

		let timedOut = false;
		let finished = false;
		const finish = (result: Partial<Result>) => {
			if (finished) return;
			finished = true;
			clearTimeout(timer);
			running.delete(child);
			resolve({ output: output(), log: log().trim(), ...result });
		};
		const timer = setTimeout(() => {
			timedOut = true;
			stop(child);
			// Something that it has started may keep the output open, which would delay the end forever.
			setTimeout(() => finish({ timedOut }), 3000).unref();
		}, timeout);

		child.on("error", (error) => finish({ startError: error.message }));
		child.on("close", (code) => finish(timedOut ? { timedOut } : code == null ? {} : { code }));
	});
}
