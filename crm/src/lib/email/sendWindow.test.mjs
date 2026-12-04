// The campaign sending window. Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/email/sendWindow.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { sendWindowProgress } from "./sendWindow.ts";

const TZ = "America/New_York";
const at = (iso) => sendWindowProgress(new Date(iso), TZ);

test("the window opens at 8 and closes at 5 on a weekday, team time", () => {
  assert.equal(at("2026-11-11T13:00:00Z"), 0); // Wed 8:00 EST
  assert.ok(Math.abs(at("2026-11-11T19:00:00Z") - 6 / 9) < 1e-9); // Wed 14:00 EST
  assert.equal(at("2026-11-11T12:59:00Z"), null); // 7:59
  assert.equal(at("2026-11-11T22:00:00Z"), null); // 17:00
});

test("weekends never send", () => {
  assert.equal(at("2026-11-14T17:00:00Z"), null); // Sat noon
  assert.equal(at("2026-11-15T17:00:00Z"), null); // Sun noon
});

test("daylight saving is handled by the time zone, not a fixed offset", () => {
  assert.equal(at("2026-07-15T12:00:00Z"), 0); // Wed 8:00 EDT
});
