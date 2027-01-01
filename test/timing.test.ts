import assert from "node:assert/strict";
import { test } from "node:test";

import { coalesce } from "../src/plugin/timing.ts";

test("Requests during a round lead to one more round, also after a mistake", async () => {
	let rounds = 0;
	let fail = false;
	const run = coalesce(async () => {
		rounds++;
		await Promise.resolve();
		if (fail) throw new Error("mistake");
	});
	await Promise.all([run(), run(), run()]);
	assert.equal(rounds, 2);
	fail = true;
	await assert.rejects(run(), /mistake/);
	fail = false;
	await run();
	assert.equal(rounds, 4);
});
