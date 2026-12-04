// The sender's database reads, against a stand-in client (review fixes of 2026-12-04).
// Run: node --experimental-strip-types --test src/lib/store/sendGuards.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// sendGuards.ts imports "@/lib/..." (the tsconfig alias); map it to src/ for plain node.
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
const { campaignBounceCounts, queueConflictFor, queueVerdictFor, IN_CHUNK } = await import("./sendGuards.ts");

/**
 * A stand-in for the Supabase client. Every query is recorded; `answer(query)` returns
 * { data, error, count }. Like the real API, an in() list too long for one request is refused.
 */
function fakeDb(answer, maxInList = 100) {
  const log = [];
  return {
    log,
    from(table) {
      const q = { table, filters: [], head: false };
      const add = (kind) => (...args) => (q.filters.push([kind, ...args]), api);
      const api = {
        select: (columns, options) => ((q.columns = columns), (q.head = Boolean(options?.head)), api),
        eq: add("eq"),
        in: add("in"),
        is: add("is"),
        ilike: add("ilike"),
        lte: add("lte"),
        not: add("not"),
        order: () => api,
        limit: () => api,
        range: (from, to) => ((q.range = [from, to]), api),
        then: (resolve) => {
          log.push(q);
          const tooLong = q.filters.find(([kind, , list]) => kind === "in" && Array.isArray(list) && list.length > maxInList);
          resolve(tooLong ? { data: null, error: { message: "URI too long" }, count: null } : answer(q));
        },
      };
      return api;
    },
  };
}
const filter = (q, kind, column) => q.filters.find(([k, c]) => k === kind && c === column)?.[2];

// --- item 6: the bounce check on a long list ------------------------------------------------------------

test("a campaign with hundreds of sent addresses is judged in small lookups, never one long one", async () => {
  const sent = Array.from({ length: 230 }, (_, i) => ({ email: `Person${i}@list.test`, status: "sent", error: null }));
  const failed = [{ email: "dead@list.test", status: "failed", error: "550 5.1.1 RESOLVER.ADR.RecipNotFound; not found" }];
  const lateBounces = new Set(["person7@list.test", "person199@list.test"]);
  const db = fakeDb((q) => {
    if (q.table === "campaign_recipients") return { data: q.range[0] === 0 ? [...sent, ...failed] : [], error: null };
    // email_suppressions: which of these addresses bounced after they were sent.
    return { data: filter(q, "in", "email").filter((e) => lateBounces.has(e)).map((email) => ({ email })), error: null };
  });
  const counts = await campaignBounceCounts(db, "c1");
  assert.deepEqual(counts, { sent: 228, bounced: 3 });
  const lookups = db.log.filter((q) => q.table === "email_suppressions");
  assert.equal(lookups.length, Math.ceil(230 / IN_CHUNK));
  for (const q of lookups) assert.ok(filter(q, "in", "email").length <= 50, "at most 50 addresses in one request");
});

test("a lookup that fails is an error for the sender to report, not a count of zero", async () => {
  const db = fakeDb((q) => (q.table === "campaign_recipients" ? { data: [{ email: "a@b.co", status: "sent", error: null }], error: null } : { data: null, error: { message: "down" } }));
  await assert.rejects(campaignBounceCounts(db, "c1"));
});

// --- items 3 and 4: what is already waiting for an address ---------------------------------------------

const campaign = (over = {}) => ({
  name: "Autumn batch",
  status: "sending",
  started_at: "2026-12-01T14:00:00Z",
  created_at: "2026-12-01T13:00:00Z",
  follow_up_after_days: null,
  follow_up_body: null,
  more_follow_ups: [],
  max_leads: null,
  ...over,
});
const recipient = (over = {}, c = {}) => ({
  id: "other",
  email: "Dana@Acme.com",
  campaign_id: "c-other",
  status: "pending",
  sent_at: null,
  replied_at: null,
  step: 1,
  created_at: "2026-12-01T13:00:00Z",
  email_campaigns: campaign(c),
  ...over,
});
const subject = { recipientId: "me", campaignId: "c-mine", campaignStartedAt: "2026-12-03T14:00:00Z", campaignCreatedAt: "2026-12-03T13:00:00Z", createdAt: "2026-12-03T13:00:00Z" };

/** A database holding these campaign rows for the address; counts answer the "past its maximum" reads. */
function queueDb(rows, counts = { sent: 0, queued: 0 }) {
  return fakeDb((q) => {
    if (q.table === "email_drafts") return { data: [], error: null };
    if (q.head) return { data: null, error: null, count: filter(q, "eq", "status") === "sent" ? counts.sent : counts.queued };
    return { data: rows, error: null };
  });
}

test("a follow-up step with no words does not make an address read as 'follow-up still to come'", async () => {
  // First follow-up sent (step 2). more_follow_ups holds two blank steps the sender will never send.
  const emailed = recipient({ status: "sent", sent_at: "2026-11-20T15:00:00Z", step: 2 }, { status: "sent", follow_up_after_days: 4, follow_up_body: "Checking in", more_follow_ups: [{ days: 3, subject: "", body: " " }, {}] });
  assert.equal(await queueConflictFor(queueDb([emailed]), "dana@acme.com", subject), null);
  // With a real second step still to come, it does wait.
  const realStep = recipient({ status: "sent", sent_at: "2026-11-20T15:00:00Z", step: 2 }, { status: "sent", follow_up_after_days: 4, follow_up_body: "Checking in", more_follow_ups: [{ days: 3, subject: "", body: "One more thing" }] });
  assert.match(await queueConflictFor(queueDb([realStep]), "dana@acme.com", subject), /follow-up is still to come/);
});

test("the address is matched exactly, whatever case it was stored in", async () => {
  const db = queueDb([recipient(), recipient({ id: "lookalike", email: "danaXacme.com" })]);
  assert.deepEqual(await queueVerdictFor(db, " DANA@acme.com ", subject), { reason: 'Already queued in the campaign "Autumn batch"', hold: false });
  assert.equal(filter(db.log.find((q) => q.table === "campaign_recipients"), "ilike", "email"), "dana@acme.com");
});

test("an email queued in a paused campaign holds the other campaign's email", async () => {
  const v = await queueVerdictFor(queueDb([recipient({}, { status: "paused" })]), "dana@acme.com", subject);
  assert.equal(v.hold, true);
  assert.match(v.reason, /which is paused$/);
});

test("an email queued past its campaign's maximum holds the other campaign's email", async () => {
  // Maximum 10, ten first emails out, this row still queued: it will not go.
  const capped = [recipient({}, { max_leads: 10 })];
  const v = await queueVerdictFor(queueDb(capped, { sent: 10, queued: 1 }), "dana@acme.com", subject);
  assert.deepEqual(v, { reason: 'Already queued in the campaign "Autumn batch", which has reached its maximum number of people', hold: true });
  // Maximum 10, four out, and it is third in line: it will go, so this one is left out as before.
  assert.equal((await queueVerdictFor(queueDb(capped, { sent: 4, queued: 3 }), "dana@acme.com", subject)).hold, false);
  // No maximum: nothing is counted at all.
  const db = queueDb([recipient()]);
  await queueVerdictFor(db, "dana@acme.com", subject);
  assert.equal(db.log.filter((q) => q.head).length, 0);
});

test("when the counts cannot be read the check fails, so the sender tries again later", async () => {
  const db = fakeDb((q) => {
    if (q.table === "email_drafts") return { data: [], error: null };
    if (q.head) return { data: null, error: { message: "down" }, count: null };
    return { data: [recipient({}, { max_leads: 10 })], error: null };
  });
  await assert.rejects(queueVerdictFor(db, "dana@acme.com", subject));
});
