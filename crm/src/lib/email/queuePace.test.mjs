// Unit tests for the queued follow-up pace (pure function, no app imports).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/email/queuePace.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { queuedAllowance, QUEUED_PER_PASS } from "./queuePace.ts";

test("nothing outside sending hours", () => {
  assert.equal(queuedAllowance({ cap: 40, sentToday: 0, progress: null }), 0);
});

test("a few at the start of the day, never a burst", () => {
  assert.equal(queuedAllowance({ cap: 40, sentToday: 0, progress: 0 }), 1);
  assert.equal(queuedAllowance({ cap: 40, sentToday: 0, progress: 0.5 }), QUEUED_PER_PASS);
});

test("never above the address's daily limit", () => {
  assert.equal(queuedAllowance({ cap: 40, sentToday: 40, progress: 0.99 }), 0);
  assert.equal(queuedAllowance({ cap: 40, sentToday: 39, progress: 0.99 }), 1);
});

test("held back when the day is ahead of the hours", () => {
  assert.equal(queuedAllowance({ cap: 40, sentToday: 10, progress: 0.25 }), 0);
});

test("89 queued at once take many passes, not one", () => {
  let sent = 0, passes = 0;
  for (let p = 0; p <= 1 && sent < 89; p += 1 / 108) { sent += queuedAllowance({ cap: 40, sentToday: sent, progress: p }); passes++; }
  assert.equal(sent, 40);
  assert.ok(passes > 20);
});
