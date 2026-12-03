// Unit tests for who a mass email goes to (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/components/compose/audience.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// audience.ts imports "@/lib/..." (the tsconfig alias); map it to src/ for plain node.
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
const { buildContext, evaluateAudience, leadCandidate, EXCLUDE_LABELS } = await import("./audience.ts");

const lead = (id, extra = {}) => ({
  id, businessName: `Shop ${id}`, email: `${id}@shop.com`, contactName: "", title: "", city: "", state: "",
  website: "", phone: "615-555-0100", status: "new", source: "lead-gen", doNotContact: false, callList: false,
  lastContactedAt: null, views: [], ...extra,
});

test("call-list leads are excluded with their own reason", () => {
  const leads = [lead("a"), lead("b", { callList: true })];
  const { included, excluded } = evaluateAudience(leads.map((l) => leadCandidate(l, "View")), buildContext(leads, [], 0, []));
  assert.deepEqual(included.map((r) => r.leadId), ["a"]);
  assert.equal(excluded.length, 1);
  assert.equal(excluded[0].excluded, "call_list");
  assert.equal(EXCLUDE_LABELS.call_list.title, "Call list: phone only");
  assert.equal(EXCLUDE_LABELS.call_list.overridable, false);
});

test("a pasted address that matches a call-list lead is excluded too", () => {
  const leads = [lead("b", { callList: true })];
  const pasted = { email: "B@shop.com", leadId: null, values: {}, origin: "Pasted list" };
  const { included, excluded } = evaluateAudience([pasted], buildContext(leads, [], 0, []));
  assert.equal(included.length, 0);
  assert.equal(excluded[0].excluded, "call_list");
});

test("do not contact still wins over call list", () => {
  const leads = [lead("c", { callList: true, doNotContact: true })];
  const { excluded } = evaluateAudience(leads.map((l) => leadCandidate(l, "View")), buildContext(leads, [], 0, []));
  assert.equal(excluded[0].excluded, "do_not_contact");
});

test("an address that can't receive email is set aside with the plain reason", () => {
  const leads = [lead("a"), lead("d", { email: "d@gmial.com" })];
  const bad = new Map([["d@gmial.com", "Looks like a typo of gmail.com"]]);
  const { included, excluded } = evaluateAudience(leads.map((l) => leadCandidate(l, "View")), buildContext(leads, [], 0, [], Date.now(), bad));
  assert.deepEqual(included.map((r) => r.leadId), ["a"]);
  assert.equal(excluded[0].excluded, "undeliverable");
  assert.equal(excluded[0].detail, "Looks like a typo of gmail.com");
  assert.equal(EXCLUDE_LABELS.undeliverable.overridable, false);
});

test("the recent-contact override can't put an undeliverable address back", () => {
  const now = Date.now();
  const leads = [lead("e", { lastContactedAt: new Date(now - 86_400_000).toISOString() })];
  const bad = new Map([["e@shop.com", "The domain doesn't accept email"]]);
  const { included, excluded } = evaluateAudience(leads.map((l) => leadCandidate(l, "View")), buildContext(leads, [], 30, ["e@shop.com"], now, bad));
  assert.equal(included.length, 0);
  assert.equal(excluded[0].excluded, "undeliverable");
});

test("without a check result nobody is set aside as undeliverable", () => {
  const leads = [lead("f")];
  const { included } = evaluateAudience(leads.map((l) => leadCandidate(l, "View")), buildContext(leads, [], 0, []));
  assert.equal(included.length, 1);
});

test("pipeline: same company domain as a lead in conversation is a warning, not an exclusion", () => {
  const leads = [
    lead("talk", { email: "owner@ridge.com", businessName: "Ridge Motorsport", status: "meeting" }),
    lead("new1", { email: "events@ridge.com", businessName: "Ridge Events" }),
    lead("other", { email: "x@apex.com", businessName: "Apex" }),
  ];
  const { included, excluded } = evaluateAudience([leadCandidate(leads[1], "View"), leadCandidate(leads[2], "View")], buildContext(leads, [], 0, []));
  assert.equal(excluded.length, 0);
  assert.equal(included.find((r) => r.leadId === "new1").warning, "Already talking to Ridge Motorsport");
  assert.equal(included.find((r) => r.leadId === "other").warning, "");
});

test("pipeline: same business name, a reply on record, and the lead itself", () => {
  const leads = [
    lead("a", { email: "a@gmail.com", businessName: "Blue Sky Dental, LLC", status: "contacted", lastReplyAt: "2026-11-01T00:00:00Z" }),
    lead("b", { email: "b@yahoo.com", businessName: "Blue Sky Dental" }),
    lead("c", { email: "c@shop.com", businessName: "Shop C", status: "replied" }),
  ];
  const { included } = evaluateAudience(leads.map((l) => leadCandidate(l, "View")), buildContext(leads, [], 0, []));
  const by = Object.fromEntries(included.map((r) => [r.leadId, r.warning]));
  assert.equal(by.a, "Already talking to Blue Sky Dental, LLC");
  assert.equal(by.b, "Already talking to Blue Sky Dental, LLC");
  assert.equal(by.c, "Already talking to Shop C");
});

test("pipeline: free-mail domains never link two companies; a pasted address matches by domain", () => {
  const leads = [
    lead("g", { email: "joe@gmail.com", businessName: "Joe's Plumbing", status: "converted" }),
    lead("h", { email: "ann@gmail.com", businessName: "Ann's Bakery" }),
    lead("r", { email: "owner@ridge.com", businessName: "Ridge", status: "proposal" }),
  ];
  const pasted = { email: "new@ridge.com", leadId: null, values: {}, origin: "Pasted list" };
  const { included } = evaluateAudience([leadCandidate(leads[1], "View"), pasted], buildContext(leads, [], 0, []));
  assert.equal(included.find((r) => r.leadId === "h").warning, "");
  assert.equal(included.find((r) => r.email === "new@ridge.com").warning, "Already talking to Ridge");
});

test("pipeline: a lost lead that never replied doesn't count", () => {
  const leads = [lead("x", { email: "x@lost.com", businessName: "Lost Co", status: "lost" }), lead("y", { email: "y@lost.com", businessName: "Other" })];
  const { included } = evaluateAudience([leadCandidate(leads[1], "View")], buildContext(leads, [], 0, []));
  assert.equal(included[0].warning, "");
});
