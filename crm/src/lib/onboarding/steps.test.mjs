// The setup checklist's rules (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/onboarding/steps.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const { STEP_KEYS, buildSteps, progressOf, progressSentence, companyDone, mailboxDone, missingTraining, withFlag, isStepKey } = await import("./steps.ts");

const blank = () => ({
  company: { name: "Syntra CRM", email: "" },
  mailboxes: { working: 0, stopped: 0 },
  training: {},
  suppressionEntries: 0,
  flags: { skipped: [], reviewed: [] },
});
const ready = () => ({
  company: { name: "Launch Control", email: "hello@example.com" },
  mailboxes: { working: 1, stopped: 0 },
  training: { business: 2, icp: 1, voice: 1, good_example: 9 },
  suppressionEntries: 12,
  flags: { skipped: [], reviewed: ["sending"] },
});
const stateOf = (facts) => Object.fromEntries(buildSteps(facts).map((s) => [s.key, s.state]));

test("a brand-new CRM has every step to do, in order", () => {
  const steps = buildSteps(blank());
  assert.deepEqual(steps.map((s) => s.key), [...STEP_KEYS]);
  assert.ok(steps.every((s) => s.state === "todo"));
  const p = progressOf(steps);
  assert.deepEqual([p.settled, p.total, p.complete, p.next.key], [0, 5, false, "company"]);
  assert.equal(progressSentence(p), "Five steps to set up before your first campaign.");
});

test("a set-up CRM is complete", () => {
  const p = progressOf(buildSteps(ready()));
  assert.deepEqual([p.settled, p.complete, p.next], [5, true, null]);
  assert.equal(progressSentence(p), "Setup is finished.");
});

test("company details need a real name and a contact email", () => {
  assert.equal(companyDone({ name: "Syntra CRM", email: "a@b.co" }), false, "the starting name doesn't count");
  assert.equal(companyDone({ name: "  ", email: "a@b.co" }), false);
  assert.equal(companyDone({ name: "Acme", email: " " }), false);
  assert.equal(companyDone({ name: "Acme", email: "a@b.co" }), true);
  const named = buildSteps({ ...blank(), company: { name: "Acme", email: "" } })[0];
  assert.match(named.detail, /contact email is still missing/);
});

test("a mailbox counts only while it works", () => {
  assert.equal(mailboxDone({ working: 0, stopped: 2 }), false);
  assert.equal(mailboxDone({ working: 1, stopped: 1 }), true);
  const stopped = buildSteps({ ...blank(), mailboxes: { working: 0, stopped: 1 } })[1];
  assert.equal(stopped.state, "todo");
  assert.match(stopped.detail, /1 address has stopped/);
});

test("training names what is still missing", () => {
  assert.deepEqual(missingTraining({}), ["what you sell", "who you sell to", "how your emails should sound", "an example email"]);
  assert.deepEqual(missingTraining({ business: 1, icp: 3, voice: 0, good_example: 1 }), ["how your emails should sound"]);
  const step = buildSteps({ ...blank(), training: { business: 1, good_example: 2 } })[2];
  assert.equal(step.state, "todo");
  assert.equal(step.detail, "Still to add: who you sell to and how your emails should sound.");
  assert.equal(stateOf({ ...blank(), training: ready().training }).training, "done");
});

test("the do-not-contact step is done by entries, or set aside by skipping", () => {
  assert.equal(stateOf(blank()).suppression, "todo");
  assert.equal(stateOf({ ...blank(), suppressionEntries: 1 }).suppression, "done");
  const skipped = { ...blank(), flags: { skipped: ["suppression"], reviewed: [] } };
  assert.equal(stateOf(skipped).suppression, "skipped");
  assert.equal(progressOf(buildSteps(skipped)).settled, 1, "a skipped step counts as settled");
  // Entries win over an old skip, and a filled list can't be skipped.
  const both = buildSteps({ ...skipped, suppressionEntries: 4 })[3];
  assert.deepEqual([both.state, both.canSkip], ["done", false]);
});

test("sending settings are done only when the person says they looked", () => {
  assert.equal(stateOf(blank()).sending, "todo");
  assert.equal(stateOf({ ...blank(), flags: { skipped: ["sending"], reviewed: [] } }).sending, "todo", "it can't be skipped");
  assert.equal(stateOf({ ...blank(), flags: { skipped: [], reviewed: ["sending"] } }).sending, "done");
});

test("only the right steps take each flag, and nothing is changed in place", () => {
  const flags = { skipped: [], reviewed: [] };
  assert.deepEqual(withFlag(flags, "skipped", "suppression", true), { skipped: ["suppression"], reviewed: [] });
  assert.deepEqual(withFlag(flags, "skipped", "company", true), flags, "company can't be skipped");
  assert.deepEqual(withFlag(flags, "reviewed", "suppression", true), flags);
  const twice = withFlag(withFlag(flags, "reviewed", "sending", true), "reviewed", "sending", true);
  assert.deepEqual(twice.reviewed, ["sending"]);
  assert.deepEqual(withFlag(twice, "reviewed", "sending", false).reviewed, []);
  assert.deepEqual(flags, { skipped: [], reviewed: [] });
});

test("the progress line spells numbers out and every action stays inside the CRM", () => {
  const partial = { ...blank(), company: ready().company, mailboxes: ready().mailboxes, suppressionEntries: 3 };
  assert.equal(progressSentence(progressOf(buildSteps(partial))), "Three of five steps done.");
  assert.equal(progressOf(buildSteps(partial)).next.key, "training");
  for (const s of [...buildSteps(blank()), ...buildSteps(ready())]) {
    assert.match(s.action.href, /^\/admin\//);
    assert.ok(s.title && s.why && s.detail && s.action.label);
  }
  assert.ok(isStepKey("mailbox") && !isStepKey("billing") && !isStepKey(null));
});

test("the copy makes no time or speed claims", () => {
  const text = [...buildSteps(blank()), ...buildSteps(ready())].flatMap((s) => [s.title, s.why, s.detail, s.action.label]).join(" ");
  assert.doesNotMatch(text, /\b(minute|minutes|hour|hours|seconds?|quick|quickly|fast|faster|instant|instantly|in no time)\b/i);
});
