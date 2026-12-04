// The Main / Setup menu grouping and the layout switch (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/nav/groups.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// The modules import "@/lib/..." (the tsconfig alias); map it to src/ for plain node.
const SRC = new URL("../../", import.meta.url).href;
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        if (s.startsWith("@/")) return next(${JSON.stringify(SRC)} + s.slice(2) + ".ts", c);
        return next(s, c);
      }`
    )
);
const { MAIN_KEYS, SETUP_KEYS, MAIN_ENTRIES, SETUP_ENTRIES, SETUP_LIST, mainOrder, reorderableMain, withMainOrder, currentEntry } = await import("./groups.ts");
const { NAV_KEYS, NAV_HREF, normalizeOrder } = await import("./order.ts");
const { parseUiPrefs, serializeUiPrefs, mergeUiPrefs, navLayoutOf, navPreviewFromParam, cookieWithNav, cookieWithFlags, emptyPrefs } = await import(
  "../prefs/uiPrefs.ts"
);

const at = (url) => {
  const u = new URL(url, "http://x");
  return [u.pathname, (name) => u.searchParams.get(name)];
};
const currentKey = (url) => currentEntry(...at(url))?.key ?? null;

test("Main and Setup carry the client's lists, in his order", () => {
  assert.deepEqual(
    MAIN_KEYS.slice(0, 7).map((k) => MAIN_ENTRIES[k].label),
    ["Today", "Mailbox & Drafts", "Pipeline", "Contacts", "Lead Gen", "Campaigns", "Analytics"]
  );
  assert.deepEqual(
    SETUP_LIST.map((e) => e.label),
    [
      "Business Profile",
      "Products & Services",
      "Target Audiences",
      "AI Training & Instructions",
      "Email Accounts",
      "Sending & Follow-up Settings",
      "Suppression Lists",
      "Integrations",
      "Workspace Settings",
    ]
  );
});

test("no page of the classic menu is lost: every classic key is in Main or reachable from Setup", () => {
  const setupPaths = SETUP_LIST.map((e) => e.href.split(/[?#]/)[0]);
  for (const k of NAV_KEYS) {
    const inMain = MAIN_KEYS.includes(k) && MAIN_ENTRIES[k].href === NAV_HREF[k];
    assert.ok(inMain || setupPaths.includes(NAV_HREF[k]), `${k} has a place`);
  }
  assert.equal(new Set([...MAIN_KEYS, ...SETUP_KEYS]).size, MAIN_KEYS.length + SETUP_KEYS.length, "no key is in both groups");
});

test("Analytics links to the route another builder owns", () => {
  assert.equal(MAIN_ENTRIES.analytics.href, "/admin/analytics");
});

test("someone who never rearranged the menu gets Main as designed", () => {
  assert.deepEqual(mainOrder([...NAV_KEYS]), [...MAIN_KEYS]);
});

test("a rearranged classic menu keeps its order in Main, and missing items go back where they belong", () => {
  const saved = normalizeOrder(["tasks", "today", "leads"]);
  const main = mainOrder(saved);
  assert.equal(main[0], "tasks");
  assert.deepEqual(
    main.filter((k) => saved.includes(k)),
    saved.filter((k) => MAIN_KEYS.includes(k)),
    "the saved order holds"
  );
  assert.ok(main.includes("analytics"), "a Main item the saved order doesn't know is put back");
  assert.deepEqual([...main].sort(), [...MAIN_KEYS].sort());
  assert.ok(!main.includes("suppression") && !main.includes("training"));
  // Junk and repeats are ignored.
  assert.deepEqual(mainOrder(["tasks", "tasks", "nope", 4]).filter((k) => k === "tasks").length, 1);
});

test("rearranging Main saves a full order that the classic menu can still use", () => {
  const before = [...NAV_KEYS];
  const main = reorderableMain(mainOrder(before));
  assert.ok(main.every((k) => NAV_KEYS.includes(k)));
  const moved = ["campaigns", ...main.filter((k) => k !== "campaigns")];
  const saved = withMainOrder(before, moved);
  assert.deepEqual([...saved].sort(), [...NAV_KEYS].sort());
  assert.equal(saved[0], "campaigns");
  assert.deepEqual(saved.slice(-2), ["suppression", "training"]);
  assert.equal(mainOrder(saved)[0], "campaigns");
  assert.deepEqual(before, [...NAV_KEYS], "the previous order isn't changed in place");
});

test("the current page is found, including pages that share a route", () => {
  assert.equal(currentKey("/admin/dashboard"), "today");
  assert.equal(currentKey("/admin"), "today");
  assert.equal(currentKey("/admin/leads/abc"), "leads");
  assert.equal(currentKey("/admin/lead-gen"), "leadgen");
  assert.equal(currentKey("/admin/settings?tab=company"), "business");
  assert.equal(currentKey("/admin/settings"), "accounts");
  assert.equal(currentKey("/admin/settings?tab=signatures"), "accounts");
  assert.equal(currentKey("/admin/settings?tab=autopilot"), "sending");
  assert.equal(currentKey("/admin/settings?tab=appearance"), null);
  assert.equal(currentKey("/admin/training"), "training");
  assert.equal(currentKey("/admin/training?section=business"), "products");
  assert.equal(currentKey("/admin/training?section=icp"), "audiences");
  assert.equal(currentKey("/admin/training?section=voice"), "training");
  assert.equal(currentKey("/admin/suppression"), "suppression");
  assert.equal(currentKey("/admin/setup"), null);
  assert.equal(currentKey("/admin/workspace"), "workspace");
});

test("every Setup link is an in-app admin path", () => {
  for (const e of [...SETUP_LIST, ...MAIN_KEYS.map((k) => MAIN_ENTRIES[k])]) assert.match(e.href, /^\/admin\/[a-z-]+/);
  assert.equal(SETUP_ENTRIES.products.href, "/admin/training?section=business#business");
});

// --- the layout switch ---------------------------------------------------------------------------

test("no saved choice means the classic menu", () => {
  for (const v of [null, undefined, "", "not json", 7, [], { nav: "sideways" }, '{"nav":"x"}']) {
    assert.equal(navLayoutOf(parseUiPrefs(v)), "classic");
  }
  assert.equal(navLayoutOf(parseUiPrefs({ nav: "setup" })), "setup");
  assert.equal(navLayoutOf(parseUiPrefs('{"nav":"setup"}')), "setup");
});

test("prefs survive a round trip and drop anything unknown", () => {
  const prefs = parseUiPrefs({ nav: "setup", onboarding: { skipped: ["suppression", "bogus", "suppression"], reviewed: ["sending"] }, extra: 1 });
  assert.deepEqual(prefs, { nav: "setup", onboarding: { skipped: ["suppression"], reviewed: ["sending"] } });
  assert.deepEqual(parseUiPrefs(serializeUiPrefs(prefs)), prefs);
  assert.equal(serializeUiPrefs(emptyPrefs()), null);
});

test("the browser's layout choice wins; checklist flags add up", () => {
  const account = parseUiPrefs({ nav: "classic", onboarding: { reviewed: ["sending"] } });
  const browser = parseUiPrefs({ nav: "setup", onboarding: { skipped: ["suppression"] } });
  assert.deepEqual(mergeUiPrefs(account, browser), { nav: "setup", onboarding: { skipped: ["suppression"], reviewed: ["sending"] } });
  assert.equal(mergeUiPrefs(parseUiPrefs({ nav: "setup" }), emptyPrefs()).nav, "setup");
});

test("?nav= accepts the two layouts and nothing else", () => {
  assert.equal(navPreviewFromParam("setup"), "setup");
  assert.equal(navPreviewFromParam("classic"), "classic");
  for (const v of [null, undefined, "", "Setup", "1", "<script>"]) assert.equal(navPreviewFromParam(v), null);
});

test("the cookie keeps what else it held, and goes away when empty", () => {
  assert.equal(cookieWithNav(undefined, "setup"), '{"nav":"setup"}');
  assert.equal(cookieWithNav('{"nav":"setup"}', null), null);
  const withFlags = cookieWithFlags('{"nav":"setup"}', { skipped: ["suppression"], reviewed: [] });
  assert.deepEqual(JSON.parse(withFlags), { nav: "setup", onboarding: { skipped: ["suppression"] } });
  assert.deepEqual(JSON.parse(cookieWithNav(withFlags, null)), { onboarding: { skipped: ["suppression"] } });
  assert.equal(cookieWithNav("garbage", "classic"), '{"nav":"classic"}');
});
