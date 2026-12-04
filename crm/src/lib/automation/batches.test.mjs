// Settings > Autopilot "Batches of new first emails": the same 1..6 the database column and the
// worker allow (tools/leadgen/leadgen/outreach_writer.py MIN_BATCHES_PER_DAY / MAX_BATCHES_PER_DAY).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/automation/batches.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { AGENT_BATCHES_DEFAULT, AGENT_BATCHES_MAX, AGENT_BATCHES_MIN, isAgentBatches, readAgentBatches } from "./batches.ts";

test("whole numbers from 1 to 6 are accepted", () => {
  for (const n of [1, 2, 3, 4, 5, 6]) assert.equal(isAgentBatches(n), true, String(n));
});

test("anything else is refused, never rounded", () => {
  for (const v of [0, 7, -1, 100, 2.5, NaN, Infinity, "3", null, undefined, true, [3], {}]) assert.equal(isAgentBatches(v), false, String(v));
});

test("a stored value is read the way the worker reads it", () => {
  assert.equal(readAgentBatches(4), 4);
  assert.equal(readAgentBatches("5"), 5);
  assert.equal(readAgentBatches(0), AGENT_BATCHES_MIN);
  assert.equal(readAgentBatches(99), AGENT_BATCHES_MAX);
  for (const junk of [null, undefined, "", "many", NaN, {}]) assert.equal(readAgentBatches(junk), AGENT_BATCHES_DEFAULT, String(junk));
});

test("the range and default match the worker's constants", () => {
  const worker = readFileSync(new URL("../../../../tools/leadgen/leadgen/outreach_writer.py", import.meta.url), "utf8");
  const range = worker.match(/MIN_BATCHES_PER_DAY, MAX_BATCHES_PER_DAY = (\d+), (\d+)/);
  const fallback = worker.match(/DEFAULT_BATCHES_PER_DAY = (\d+)/);
  assert.ok(range && fallback, "the worker's constants were not found");
  assert.deepEqual([Number(range[1]), Number(range[2]), Number(fallback[1])], [AGENT_BATCHES_MIN, AGENT_BATCHES_MAX, AGENT_BATCHES_DEFAULT]);
});
