import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { Lists, type Options } from "../src/plugin/lists.ts";
import { FakeProject, isRunning, sleep, temporary, until } from "./helpers.ts";

const MINUTE = 60_000;

/** Lists with a clock that only moves when it is told to. */
async function setup(options: Partial<Options> & { every?: number } = {}) {
	const root = temporary();
	const project = new FakeProject(join(root, "scripts"));
	const clock = { now: 1_800_000_000_000, minutes: options.every ?? 0 };
	const create = async () => {
		const lists = new Lists({
			folder: join(root, "scripts"),
			memory: join(root, "lists.json"),
			minutes: () => clock.minutes,
			limit: () => 2,
			changed: () => {},
			now: () => clock.now,
			...options,
		});
		await lists.load();
		return lists;
	};
	const lists = await create();
	const list = () => lists.get("forum")!;
	const idle = () => until("the script has ended", () => !list().running && !(list() as unknown as { busy: boolean }).busy);
	/** Moves the clock on, and returns whether a check was started. */
	const wait = async (minutes: number) => {
		clock.now += minutes * MINUTE;
		const before = project.runs.length;
		lists.tick();
		await sleep(5);
		await idle();
		return project.runs.length > before;
	};
	return { root, project, clock, lists, list, idle, wait, create };
}

test("A new list does not run before it is allowed to", async () => {
	const { lists, project, wait } = await setup();
	assert.equal(await wait(100_000), false);
	assert.equal(await lists.updateAll(), false);
	assert.deepEqual(project.runs, []);
});

test("A list is read from its script", async () => {
	const { lists, list, project } = await setup();
	assert.equal(await lists.update("forum"), true);
	assert.deepEqual(list().entries, [
		{ id: "gpu", title: "GPU thread", count: 2, url: "https://example.com/gpu" },
		{ id: "mods", title: "Mods & maps", count: 0 },
	]);
	assert.deepEqual(project.runs, ["run"]);
	assert.equal(lists.problem(list()), undefined);
});

test("The timer runs a list once per interval, also after the computer was asleep", async () => {
	const { wait, project } = await setup({ every: 15 });
	assert.equal(await wait(0), true);
	assert.equal(await wait(14), false);
	assert.equal(await wait(1), true);
	assert.equal(await wait(600), true);
	assert.equal(await wait(1), false);
	assert.equal(project.runs.length, 3);
});

test("The timer goes on where it was after a restart, and keeps working if the clock is set back", async () => {
	const { wait, lists, clock, create, project } = await setup({ every: 15 });
	await wait(0);
	await lists.saved();
	const again = await create();
	assert.equal(again.get("forum")!.entries!.length, 2);
	again.tick();
	assert.equal(project.runs.length, 1);
	clock.now -= 1000 * MINUTE;
	assert.equal(await wait(0), true);
});

test("Pressing update five times starts one run, also shortly after it has finished", async () => {
	const { lists, clock, project } = await setup();
	project.change({ delay: 0.2 });
	const results = await Promise.all(Array.from({ length: 5 }, () => lists.update("forum")));
	assert.equal(results.filter(Boolean).length, 1);
	clock.now += 9000;
	assert.equal(await lists.update("forum"), false);
	clock.now += 1000;
	assert.equal(await lists.update("forum"), true);
	assert.equal(project.runs.length, 2);
});

test("A press marks an entry, without checking the websites", async () => {
	const { lists, list, project } = await setup();
	await lists.update("forum");
	const { checked } = list();
	assert.equal(await lists.press("forum", "gpu"), true);
	assert.equal(list().entries![0]!.count, 0);
	assert.equal(list().checked, checked);
	assert.deepEqual(project.runs, ["run", "run --pressed gpu"]);
});

test("Presses during a run wait until it is over, and none is lost", async () => {
	const { lists, list, project, idle } = await setup();
	await lists.update("forum");
	project.change({ delay: 0.3 });
	(lists.get("forum") as unknown as { finished: number }).finished = 0;
	const running = lists.update("forum");
	await until("it is running", () => list().running);
	await Promise.all(["gpu", "gpu", "mods"].map((id) => lists.press("forum", id)));
	await running;
	await idle();
	assert.deepEqual(project.runs, ["run", "run", "run --pressed gpu", "run --pressed mods"]);
	assert.equal(list().entries![0]!.count, 0);
});

test("Asking for updates while the script is told about a press leads to one check", async () => {
	const { lists, project, clock, idle } = await setup();
	await lists.update("forum");
	clock.now += MINUTE;
	const pressed = lists.press("forum", "gpu");
	assert.deepEqual(await Promise.all([lists.update("forum"), lists.update("forum"), lists.update("forum")]), [true, true, true]);
	assert.equal(await pressed, true);
	await idle();
	assert.deepEqual(project.runs, ["run", "run --pressed gpu", "run"]);
});

test("An id that cannot be handed to a script does not block the list", async () => {
	const { lists, project, clock } = await setup();
	await lists.update("forum");
	assert.equal(await lists.press("forum", "a\0b"), false);
	clock.now += MINUTE;
	assert.equal(await lists.update("forum"), true);
	assert.deepEqual(project.runs, ["run", "run"]);
});

test("A press that the script cannot handle is reported, and changes nothing", async () => {
	const { lists, list, project } = await setup();
	await lists.update("forum");
	project.change({ mode: "deaf" });
	assert.equal(await lists.press("forum", "gpu"), false);
	assert.equal(list().entries![0]!.count, 2);
	assert.equal(lists.problem(list()), undefined);
});

test("The timer tries once more after a failure before it warns, and then waits longer and longer", async () => {
	const { lists, list, project, wait } = await setup({ every: 15 });
	await wait(0);
	project.change({ mode: "crash" });
	assert.equal(await wait(15), true);
	assert.equal(lists.problem(list()), undefined, "one failure is not worth a warning");
	assert.equal(await wait(1), true);
	assert.equal(lists.problem(list())?.short, "Crashed");
	assert.match(lists.problem(list())!.message, /RuntimeError: the forum is on fire/);
	assert.match(lists.problem(list())!.log!, /Traceback/);
	assert.equal(list().entries![0]!.count, 2, "the last known number stays");

	for (const minutes of [15, 30, 60, 60, 60]) {
		assert.equal(await wait(minutes - 1), false, `still waiting for ${minutes} minutes`);
		assert.equal(await wait(1), true);
	}
	project.change({ mode: undefined });
	assert.equal(await wait(60), true);
	assert.equal(lists.problem(list()), undefined);
	assert.equal(await wait(15), true, "back to the usual time");
});

test("A list that is checked less often than every hour keeps its time when it fails", async () => {
	const { project, wait } = await setup({ every: 180 });
	project.change({ mode: "crash" });
	await wait(0);
	assert.equal(await wait(1), true);
	assert.equal(await wait(179), false);
	assert.equal(await wait(1), true);
	assert.equal(await wait(179), false);
});

test("Someone who presses update is told about a failure right away, and it does not run again by itself", async () => {
	const { lists, list, project, wait } = await setup();
	project.change({ mode: "crash" });
	await lists.update("forum");
	assert.equal(lists.problem(list())?.short, "Crashed");
	assert.equal(await wait(1000), false);
});

test("If a website blocks every entry, it is asked less often", async () => {
	const { lists, list, project, wait } = await setup({ every: 15 });
	project.change({ mode: "captcha" });
	await wait(0);
	assert.equal(list().entries![0]!.error, "Captcha");
	assert.equal(lists.problem(list()), undefined, "the entries say it themselves");
	assert.equal(await wait(15), true);
	assert.equal(await wait(15), false);
	assert.equal(await wait(15), true);
	project.change({ mode: undefined });
	assert.equal(await wait(60), true);
	assert.equal(list().entries![0]!.error, undefined);
	assert.equal(await wait(15), true);
});

test("An endless script is stopped, together with what it has started", async () => {
	const { lists, list, project } = await setup({ limit: () => 700 / MINUTE });
	project.change({ mode: "endless" });
	await lists.update("forum");
	assert.equal(lists.problem(list())?.short, "Too slow");
	const child = Number(readFileSync(join(project.folder, "child.txt"), "utf8"));
	await until("what it has started has ended", () => !isRunning(child));
});

test("A script that is stopped is not started again a minute later", async () => {
	const { lists, list, project, wait } = await setup({ every: 15, limit: () => 700 / MINUTE });
	project.change({ mode: "endless" });
	assert.equal(await wait(0), true);
	assert.equal(lists.problem(list())?.short, "Too slow");
	assert.equal(await wait(14), false);
});

test("Scripts that print nonsense are told what is wrong, and an exit code does not spoil a good list", async () => {
	const { lists, list, project, clock } = await setup();
	project.change({ mode: "nonsense" });
	await lists.update("forum");
	assert.deepEqual(lists.problem(list()), {
		short: "Bad list",
		message: "The last line that the script printed is not a list: finished",
		log: undefined,
	});
	project.change({ mode: "exit" });
	clock.now += MINUTE;
	await lists.update("forum");
	assert.equal(lists.problem(list()), undefined);
});

test("A missing Python and a missing script are explained", async () => {
	const { lists, list, root, clock } = await setup({ command: () => "no-such-python" });
	await lists.update("forum");
	assert.equal(lists.problem(list())?.short, "No Python");

	const other = await setup();
	await other.lists.update("forum");
	rmSync(join(other.root, "scripts", "forum"), { recursive: true });
	assert.equal(await other.lists.scan(), true);
	assert.equal(other.lists.problem(other.list())?.short, "Missing");
	assert.equal(other.list().entries!.length, 2, "it is still known what was in it");
	assert.ok(root && clock);
});

test("The time until the next check is counted from the end of the last one", async () => {
	const { lists, list, project, clock, idle, wait } = await setup({ every: 5 });
	project.change({ delay: 0.3 });
	lists.tick();
	await until("it is running", () => project.runs.length == 1);
	clock.now += 8 * MINUTE;
	await idle();
	assert.equal(list().checked, clock.now);
	assert.equal(await wait(4), false);
	assert.equal(await wait(1), true);
});

test("Folders appear and disappear by themselves", async () => {
	const { root, lists } = await setup();
	new FakeProject(join(root, "scripts"), "server");
	assert.equal(await lists.scan(), true);
	assert.deepEqual(
		lists.all().map(({ name }) => name),
		["forum", "server"],
	);
	assert.equal(await lists.scan(), false);
	rmSync(join(root, "scripts", "server"), { recursive: true });
	assert.equal(await lists.scan(), true);
	assert.equal(lists.get("server"), undefined);
});
