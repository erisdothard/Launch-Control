// Run: node --experimental-strip-types --test src/lib/layout/prefs.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LAYOUT,
  PANELS,
  TABLES,
  clampWidth,
  dragColumn,
  isCollapsed,
  mergeLayout,
  panelWidth,
  parseLayout,
  serialiseLayout,
  tableColumns,
  tableDefaults,
} from "./prefs.ts";

test("a width is pulled inside its limits and rounded", () => {
  const range = PANELS.inboxList;
  assert.equal(clampWidth(range, 100), range.min);
  assert.equal(clampWidth(range, 9999), range.max);
  assert.equal(clampWidth(range, 400.6), 401);
  for (const junk of [Number.NaN, Infinity, "400", null, undefined, {}]) assert.equal(clampWidth(range, junk), range.def);
});

test("the designed layout serialises to almost nothing and reads back as itself", () => {
  assert.equal(serialiseLayout(DEFAULT_LAYOUT), "v1");
  assert.deepEqual(parseLayout("v1"), DEFAULT_LAYOUT);
  assert.deepEqual(parseLayout(undefined), DEFAULT_LAYOUT);
  assert.equal(panelWidth(DEFAULT_LAYOUT, "todayDraft"), PANELS.todayDraft.def);
  assert.deepEqual(tableColumns(DEFAULT_LAYOUT, "leads"), tableDefaults("leads"));
});

test("a changed layout survives the cookie and uses only cookie-safe characters", () => {
  const prefs = mergeLayout(DEFAULT_LAYOUT, {
    widths: { inboxList: 412, todayDraft: 640 },
    collapsed: { inboxFolders: true },
    columns: { leads: [260, 150, 180] },
  });
  const cookie = serialiseLayout(prefs);
  assert.match(cookie, /^[A-Za-z0-9!._-]+$/);
  assert.equal(cookie, "v1!w.inboxList-412_todayDraft-640!c.inboxFolders!t.leads-260-150-180");
  // A list dragged back to exactly its designed widths costs nothing in the cookie.
  assert.equal(serialiseLayout(mergeLayout(DEFAULT_LAYOUT, { columns: { leads: tableDefaults("leads") } })), "v1");
  assert.deepEqual(parseLayout(cookie), prefs);
  assert.equal(panelWidth(parseLayout(cookie), "inboxList"), 412);
  assert.ok(isCollapsed(parseLayout(cookie), "inboxFolders"));
  assert.ok(!isCollapsed(parseLayout(cookie), "inboxList"));
});

test("a tampered or stale cookie can never produce a width outside the limits", () => {
  const wild = parseLayout("v1!w.inboxList-5_todayDraft-99999!t.leads-1-99999-200_customers-300-120");
  assert.equal(panelWidth(wild, "inboxList"), PANELS.inboxList.min);
  assert.equal(panelWidth(wild, "todayDraft"), PANELS.todayDraft.max);
  assert.deepEqual(tableColumns(wild, "leads"), [TABLES.leads[0].min, TABLES.leads[1].max, 200]);
  // The wrong number of columns is the designed table, not a half-applied one.
  assert.deepEqual(tableColumns(wild, "customers"), tableDefaults("customers"));
  for (const junk of [
    "",
    "v2!w.inboxList-400",
    "w.inboxList-400",
    "v1!w.inboxList-abc",
    "v1!w.__proto__-400",
    "v1!w.constructor-400!c.toString",
    "v1!x.inboxList-400",
    "v1!w.inboxList-400-500",
    "v1!c.nothing",
    'v1!w.inboxList-400;}body{display:none',
    "v1!w.inboxList--400",
    `v1!w.${"a".repeat(700)}-1`,
    42,
    null,
  ]) {
    assert.deepEqual(parseLayout(junk), DEFAULT_LAYOUT, String(junk));
  }
});

test("putting something back as designed removes it from the cookie", () => {
  const moved = mergeLayout(DEFAULT_LAYOUT, { widths: { inboxList: 400 }, collapsed: { inboxList: true }, columns: { customers: [320, 120, 140] } });
  const back = mergeLayout(moved, { widths: { inboxList: null }, collapsed: { inboxList: false }, columns: { customers: null } });
  assert.equal(serialiseLayout(back), "v1");
  // A width dragged back onto the designed one is not worth a cookie entry either.
  assert.equal(serialiseLayout(mergeLayout(DEFAULT_LAYOUT, { widths: { inboxList: PANELS.inboxList.def } })), "v1");
  // Changing one thing leaves the rest alone.
  const both = mergeLayout(moved, { widths: { todayDraft: 600 } });
  assert.equal(panelWidth(both, "inboxList"), 400);
  assert.equal(panelWidth(both, "todayDraft"), 600);
  assert.ok(isCollapsed(both, "inboxList"));
});

test("a column divider follows the pointer and stops at either neighbour's limit", () => {
  const specs = TABLES.leads;
  const start = [230, 140, 200]; // Status, Last contact, Next step
  // Between Status and Last contact: Status takes what Last contact gives.
  assert.deepEqual(dragColumn(start, specs, 1, 20), [250, 120, 200]);
  assert.deepEqual(dragColumn(start, specs, 1, -40), [190, 180, 200]);
  // Last contact cannot go under its minimum, so the divider stops there.
  assert.deepEqual(dragColumn(start, specs, 1, 500), [260, 110, 200]);
  // Status cannot go under its minimum either.
  assert.deepEqual(dragColumn(start, specs, 1, -500), [150, 220, 200]);
  // Before the first column only that column changes; the name takes the slack.
  assert.deepEqual(dragColumn(start, specs, 0, 30), [200, 140, 200]);
  assert.deepEqual(dragColumn(start, specs, 0, -900), [specs[0].max, 140, 200]);
  // The total width of two neighbours never changes.
  for (const dx of [-333, -7.4, 0, 3.6, 77, 1e6]) {
    const next = dragColumn(start, specs, 2, dx);
    assert.equal(next[1] + next[2], start[1] + start[2]);
    next.forEach((w, i) => assert.ok(w >= specs[i].min && w <= specs[i].max && Number.isInteger(w), `${dx}: ${next}`));
  }
  // Nonsense in, the same widths out.
  assert.deepEqual(dragColumn(start, specs, 9, 10), start);
  assert.deepEqual(dragColumn(start, specs, 1, Number.NaN), start);
  assert.deepEqual(dragColumn([1, 2], specs, 1, 10), [1, 2]);
});
