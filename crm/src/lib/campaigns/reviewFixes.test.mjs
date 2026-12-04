// Tests for the fixes from the two independent reviews of 2026-12-04 (pure rules; the database
// reads behind them are in ../store/sendGuards.test.mjs).
// Run: node --experimental-strip-types --test src/lib/campaigns/reviewFixes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// These modules import "@/lib/..." (the tsconfig alias); map it to src/ for plain node.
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
const { queueVerdict, queueConflict, queueSkipReason, queueHoldNote, isQueueHoldNote } = await import("./queueConflict.ts");
const { isPastCap, finishedAtCap, heldBackReason, isHeldBack, maxLeadsLeft } = await import("./sendChecks.ts");
const { toFollowUpSteps, followUpStepCount } = await import("./followUps.ts");
const { inheritedLimits, copyLeaveOutList } = await import("./carryOver.ts");
const { WIZARD_DONE_KEY, WIZARD_MAX_CANDIDATES, finishWizardCopy, keepWizardCopy, packWizardDraft, parseWizardDraft, readWizardCopy, restoredListNote, staleOverrides, wizardIsDone, wizardKey } =
  await import("./wizardDraft.ts");
const { likeLiteral, pickExactAddress, sameAddress } = await import("../email/exactAddress.ts");

// --- item 3: a paused or capped campaign holds the other email, it does not kill it -----------------

const row = (over = {}) => ({
  recipientId: "other",
  campaignId: "c-other",
  campaignName: "Autumn batch",
  campaignStatus: "sending",
  campaignStartedAt: "2026-12-01T14:00:00Z",
  campaignCreatedAt: "2026-12-01T13:00:00Z",
  status: "pending",
  sentAt: null,
  repliedAt: null,
  step: 1,
  followUps: 0,
  createdAt: "2026-12-01T13:00:00Z",
  ...over,
});
const me = (over = {}) => ({ recipientId: "me", campaignId: "c-mine", campaignStartedAt: "2026-12-03T14:00:00Z", campaignCreatedAt: "2026-12-03T13:00:00Z", createdAt: "2026-12-03T13:00:00Z", ...over });

test("an email ahead in a sending campaign still means this one is left out", () => {
  assert.deepEqual(queueVerdict(me(), [row()]), { reason: 'Already queued in the campaign "Autumn batch"', hold: false });
});

test("an email ahead in a PAUSED campaign holds this one instead of skipping it for good", () => {
  const v = queueVerdict(me(), [row({ campaignStatus: "paused" })]);
  assert.equal(v.hold, true);
  assert.equal(v.reason, 'Already queued in the campaign "Autumn batch", which is paused');
  // Building a list still hears about it as a conflict.
  assert.match(queueConflict({ recipientId: null, campaignId: null }, [row({ campaignStatus: "paused" })]), /^Already queued in/);
});

test("an email ahead that is past its campaign's maximum holds this one too", () => {
  const v = queueVerdict(me(), [row({ capHeld: true })]);
  assert.deepEqual(v, { reason: 'Already queued in the campaign "Autumn batch", which has reached its maximum number of people', hold: true });
});

test("a conflict that settles the matter wins over a hold", () => {
  const paused = row({ campaignStatus: "paused" });
  const live = row({ recipientId: "third", campaignId: "c-third", campaignName: "Spring" });
  assert.equal(queueVerdict(me(), [paused, live]).hold, false);
  const waiting = row({ recipientId: "fourth", campaignId: "c-4", status: "sent", sentAt: "2026-12-01T15:00:00Z", followUps: 1 });
  assert.match(queueVerdict(me(), [paused, waiting]).reason, /follow-up is still to come/);
  assert.equal(queueVerdict(me(), [paused], { inboxDraft: true }).hold, false);
});

test("the note on a held email says what it is waiting for, and is told apart from a skip", () => {
  const note = queueHoldNote('Already queued in the campaign "Autumn batch", which is paused');
  assert.equal(note, 'Waiting: already queued in the campaign "Autumn batch", which is paused. This email goes, or is left out, once that campaign moves on.');
  assert.equal(isQueueHoldNote(note), true);
  assert.equal(isQueueHoldNote(queueSkipReason("Already queued in another campaign")), false);
  assert.equal(isQueueHoldNote(null), false);
});

test("two sending campaigns with no follow-ups: the later one sees the email the earlier one just sent", () => {
  // The earlier campaign sent to this address after my email was queued. It sends no follow-ups.
  const justSent = row({ status: "sent", sentAt: "2026-12-04T15:00:00Z", followUps: 0 });
  assert.deepEqual(queueVerdict(me(), [justSent]), { reason: 'Already emailed by the campaign "Autumn batch" while this one was waiting', hold: false });
  // An email that went before mine was queued is the recent-contact rule's business, as before.
  assert.equal(queueVerdict(me(), [row({ status: "sent", sentAt: "2026-12-02T15:00:00Z", followUps: 0 })]), null);
  // This campaign's own earlier email is not a conflict.
  assert.equal(queueVerdict(me(), [{ ...justSent, campaignId: "c-mine" }]), null);
});

// --- item 3: a campaign at its maximum finishes ---------------------------------------------------------

test("a campaign that has emailed its maximum is finished, with the rest held back", () => {
  assert.equal(finishedAtCap({ maxLeads: 10, firstEmailsSent: 10, queued: 10, sending: 0 }), true);
  assert.equal(finishedAtCap({ maxLeads: 10, firstEmailsSent: 9, queued: 11, sending: 0 }), false); // one more to send
  assert.equal(finishedAtCap({ maxLeads: 10, firstEmailsSent: 10, queued: 3, sending: 1 }), false); // one is mid-send
  assert.equal(finishedAtCap({ maxLeads: 10, firstEmailsSent: 10, queued: 0, sending: 0 }), false); // nothing to hold back
  assert.equal(finishedAtCap({ maxLeads: null, firstEmailsSent: 500, queued: 20, sending: 0 }), false); // no maximum
  assert.equal(maxLeadsLeft(10, 10), 0);
});

test("held-back emails carry a reason a person can act on", () => {
  assert.equal(heldBackReason(10), "Held back: this campaign reached its maximum of 10 people, so this email was not sent. Duplicate the campaign to email them.");
  assert.match(heldBackReason(1), /maximum of 1 person,/);
  assert.equal(isHeldBack(heldBackReason(10)), true);
  assert.equal(isHeldBack("Unsubscribed"), false);
});

test("which queued emails are past a campaign's maximum", () => {
  assert.equal(isPastCap(10, 10, 1), true);
  assert.equal(isPastCap(10, 4, 6), false); // the sixth in line is the tenth person
  assert.equal(isPastCap(10, 4, 7), true);
  assert.equal(isPastCap(null, 400, 400), false);
});

// --- item 4: one follow-up count everywhere ------------------------------------------------------------

test("blank and malformed follow-up steps are not counted, exactly as the sender drops them", () => {
  const more = [{ days: 3, subject: "", body: "   " }, { days: "4", body: "text" }, null, { days: 5, subject: "", body: "Last one" }];
  assert.deepEqual(toFollowUpSteps(more), [{ days: 5, subject: "", body: "Last one" }]);
  assert.equal(followUpStepCount({ follow_up_after_days: 4, follow_up_body: "Checking in", more_follow_ups: more }), 2);
  assert.equal(followUpStepCount({ follow_up_after_days: 4, follow_up_body: "Checking in", more_follow_ups: [{}, {}] }), 1); // the raw count said 3
  assert.equal(followUpStepCount({ follow_up_after_days: 4, follow_up_body: "  ", more_follow_ups: more }), 0);
  assert.equal(followUpStepCount({ follow_up_after_days: null, follow_up_body: "x", more_follow_ups: more }), 0);
});

// --- item 2: what a split-off or duplicated campaign takes with it ------------------------------------

test("the campaign made from a draft's approved emails inherits its limits", () => {
  const draft = { id: "d", name: "Batch", max_leads: 10, agent_note: "Offer the audit", bounces_acknowledged: 2, daily_limit: 20 };
  assert.deepEqual(inheritedLimits(draft), { max_leads: 10, agent_note: "Offer the audit", bounces_acknowledged: 2 });
  // A database from before those columns: nothing to carry, and the insert names no missing column.
  assert.deepEqual(inheritedLimits({ id: "d", name: "Batch" }), {});
  assert.deepEqual(inheritedLimits({ max_leads: null, agent_note: null, bounces_acknowledged: 0 }), { max_leads: null, agent_note: null, bounces_acknowledged: 0 });
});

/** A stand-in for the database client: records what was asked and answers from `tables`. */
function fakeDb(tables, fail = {}) {
  const log = [];
  return {
    log,
    from(table) {
      const q = { table, op: "select", filters: [], rows: null };
      const api = {
        select: () => api,
        order: () => api,
        eq: (col, val) => (q.filters.push([col, val]), api),
        range: (from, to) => ((q.range = [from, to]), api),
        upsert: (rows, options) => ((q.op = "upsert"), (q.rows = rows), (q.options = options), api),
        then: (resolve) => {
          log.push(q);
          if (fail[`${table}:${q.op}`]) return resolve({ data: null, error: fail[`${table}:${q.op}`] });
          if (q.op === "upsert") {
            tables[table].push(...q.rows);
            return resolve({ data: null, error: null });
          }
          const rows = tables[table].filter((r) => q.filters.every(([c, v]) => r[c] === v));
          return resolve({ data: rows.slice(q.range[0], q.range[1] + 1), error: null });
        },
      };
      return api;
    },
  };
}

test("a campaign's leave-out list is copied, not moved, to the campaign made from it", async () => {
  const tables = {
    campaign_suppressions: [
      { campaign_id: "draft", kind: "email", value: "dana@acme.com", label: "Dana@Acme.com", created_by: "max@x.com" },
      { campaign_id: "draft", kind: "company", value: "apexracing", label: "Apex Racing, LLC", created_by: "max@x.com" },
      { campaign_id: "other", kind: "domain", value: "elsewhere.test", label: "elsewhere.test", created_by: null },
    ],
  };
  const db = fakeDb(tables);
  assert.equal(await copyLeaveOutList(db, "draft", "new"), 2);
  assert.deepEqual(tables.campaign_suppressions.filter((r) => r.campaign_id === "new").map((r) => [r.kind, r.value, r.label]), [["email", "dana@acme.com", "Dana@Acme.com"], ["company", "apexracing", "Apex Racing, LLC"]]);
  // The draft still has its own, and nobody else's entries came along.
  assert.equal(tables.campaign_suppressions.filter((r) => r.campaign_id === "draft").length, 2);
  assert.deepEqual(db.log.find((q) => q.op === "upsert").options, { onConflict: "campaign_id,kind,value", ignoreDuplicates: true });
});

test("a failed copy stops the hand-off; a database without the table has nothing to copy", async () => {
  await assert.rejects(copyLeaveOutList(fakeDb({ campaign_suppressions: [] }, { "campaign_suppressions:select": { code: "57014", message: "timeout" } }), "draft", "new"));
  const some = { campaign_suppressions: [{ campaign_id: "draft", kind: "email", value: "a@b.co", label: "a@b.co", created_by: null }] };
  await assert.rejects(copyLeaveOutList(fakeDb(some, { "campaign_suppressions:upsert": { code: "23503", message: "fk" } }), "draft", "new"));
  assert.equal(await copyLeaveOutList(fakeDb({ campaign_suppressions: [] }, { "campaign_suppressions:select": { code: "PGRST205", message: "no table" } }), "draft", "new"), 0);
});

// --- item 7: the New Campaign page's browser copy across tabs -------------------------------------------

const NOW = Date.parse("2026-12-04T15:00:00Z");
const memoryStore = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), has: (k) => m.has(k) };
};
const work = (over = {}) => ({
  draftId: null,
  workId: "work-1",
  savedAt: NOW - 60_000,
  candidates: [{ email: "dana@acme.com", leadId: null, values: {}, origin: "Pasted list" }],
  overrides: [],
  skipDays: 7,
  accountId: "acc-1",
  includeSignature: true,
  subject: "Idea",
  body: "Hi",
  attachments: [],
  edits: {},
  dailyLimit: 20,
  followUp: { enabled: false, days: 4, subject: "", body: "", more: [] },
  name: "",
  when: { mode: "now" },
  ...over,
});

test("after one tab sends, another tab holding the same work cannot write it back", () => {
  const store = memoryStore();
  const key = wizardKey(null);
  // Tab B is writing; its copy is kept. Tab A opens New Campaign and brings that copy back.
  assert.equal(keepWizardCopy(store, key, work(), NOW), "kept");
  const inTabA = readWizardCopy(store, key, null, NOW);
  assert.equal(inTabA.workId, "work-1");
  // Tab A sends it.
  finishWizardCopy(store, key, inTabA.workId, NOW);
  assert.equal(store.has(key), false);
  // Tab B's next keystroke: nothing is written, and it is told the work is done.
  assert.equal(keepWizardCopy(store, key, work({ subject: "Idea!", savedAt: NOW + 1000 }), NOW + 1000), "done");
  assert.equal(store.has(key), false);
  // So the next New Campaign has nothing to offer.
  assert.equal(readWizardCopy(store, key, null, NOW + 2000), null);
  assert.equal(wizardIsDone(store.getItem(WIZARD_DONE_KEY), "work-1", NOW + 2000), true);
});

test("a copy of work already sent is never brought back, even if something wrote it again", () => {
  const store = memoryStore();
  const key = wizardKey(null);
  finishWizardCopy(store, key, "work-1", NOW);
  store.setItem(key, packWizardDraft(work()));
  assert.equal(readWizardCopy(store, key, null, NOW), null);
  assert.equal(store.has(key), false);
});

test("new work in another tab is still kept: only the work that was sent is refused", () => {
  const store = memoryStore();
  const key = wizardKey(null);
  finishWizardCopy(store, key, "work-1", NOW);
  assert.equal(keepWizardCopy(store, key, work({ workId: "work-2" }), NOW), "kept");
  assert.equal(readWizardCopy(store, key, null, NOW).workId, "work-2");
  // A copy from before work ids existed still comes back.
  store.setItem(key, packWizardDraft(work({ workId: undefined })));
  assert.equal(readWizardCopy(store, key, null, NOW).workId, "");
  assert.equal(wizardIsDone("not json", "work-1", NOW), false);
  assert.equal(wizardIsDone(store.getItem(WIZARD_DONE_KEY), "", NOW), false);
});

test("a list longer than the limit says how many did not come back", () => {
  const many = Array.from({ length: WIZARD_MAX_CANDIDATES + 25 }, (_, i) => ({ email: `p${i}@list.test`, leadId: null, values: {}, origin: "" }));
  const back = parseWizardDraft(packWizardDraft(work({ candidates: many })), null, NOW);
  assert.equal(back.candidates.length, WIZARD_MAX_CANDIDATES);
  assert.equal(back.candidatesCut, 25);
  assert.match(restoredListNote({ cut: 25, setAside: 0, overridesDropped: 0 }), /the last 25 people are missing\. Add them again before you send\./);
  assert.equal(parseWizardDraft(packWizardDraft(work()), null, NOW).candidatesCut, 0);
  // The count is about one read: it is never stored with the work.
  assert.equal(JSON.parse(packWizardDraft({ ...work(), candidatesCut: 25 })).candidatesCut, undefined);
});

test("bringing a list back clears 'include anyway' for anyone emailed since, and says who was set aside", () => {
  const savedAt = NOW - 86_400_000;
  const leads = [
    { id: "11111111-1111-1111-1111-111111111111", email: "Dana@Acme.com", lastContactedAt: new Date(NOW - 3_600_000).toISOString() }, // emailed since
    { id: "22222222-2222-2222-2222-222222222222", email: "sam@ridge.com", lastContactedAt: new Date(savedAt - 86_400_000).toISOString() }, // before the copy
    { id: "33333333-3333-3333-3333-333333333333", email: "", lastContactedAt: new Date(NOW).toISOString() },
  ];
  const candidates = [
    { email: "dana@acme.com", leadId: null, values: {}, origin: "" },
    { email: "sam@ridge.com", leadId: "22222222-2222-2222-2222-222222222222", values: {}, origin: "" },
    { email: "", leadId: "33333333-3333-3333-3333-333333333333", values: {}, origin: "" },
  ];
  const overrides = ["dana@acme.com", "sam@ridge.com", "lead:33333333-3333-3333-3333-333333333333", "gone@nowhere.test"];
  assert.deepEqual(staleOverrides(overrides, candidates, leads, savedAt), ["dana@acme.com", "lead:33333333-3333-3333-3333-333333333333"]);
  assert.equal(restoredListNote({ cut: 0, setAside: 0, overridesDropped: 0 }), "");
  const note = restoredListNote({ cut: 0, setAside: 3, overridesDropped: 1 });
  assert.match(note, /checked again just now: 3 people can't be emailed/);
  assert.match(note, /1 person you had chosen to include anyway has been emailed since, so that choice was cleared\./);
});

// --- item 9: an address from a public form is never a search pattern -----------------------------------

test("wildcards in a visitor's address are escaped, and only the exact address counts", () => {
  assert.equal(likeLiteral("%@gmail.com"), "\\%@gmail.com");
  assert.equal(likeLiteral("a_b\\c@x.com"), "a\\_b\\\\c@x.com");
  const leads = [
    { id: "1", email: "dana@gmail.com" },
    { id: "2", email: " A_B@x.com " },
    { id: "3", email: null },
  ];
  // What a "%@gmail.com" or "*@gmail.com" pattern would have matched is not that address.
  assert.equal(pickExactAddress(leads, "%@gmail.com"), null);
  assert.equal(pickExactAddress(leads, "*@gmail.com"), null);
  assert.equal(pickExactAddress(leads, "axb@x.com"), null);
  // A lead stored in mixed case is still found by the lowercased address.
  assert.equal(pickExactAddress(leads, "a_b@x.com").id, "2");
  assert.equal(pickExactAddress(null, "a@b.co"), null);
  assert.equal(sameAddress("", ""), false);
});
