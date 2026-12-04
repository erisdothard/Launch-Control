// Expected send times, sending-health words, the campaign wizard's browser copy, the "already has an
// email waiting" exclusion, and the campaign status sentence with settings.
// Run: node --experimental-strip-types --test src/lib/campaigns/schedule.test.mjs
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
const { expectedSendTimes, expectedWords } = await import("./schedule.ts");
const { campaignActivity, pauseReasonWords, validateSettings } = await import("./review.ts");
const { packWizardDraft, parseWizardDraft, wizardHasWork, wizardKey, WIZARD_DRAFT_MAX_AGE_MS } = await import("./wizardDraft.ts");
const { dnsStatus, dnsSummary, haltReasons, NO_COMPLAINT_FEED, rateWords } = await import("../agents/sendingStatus.ts");
const { buildContext, evaluateAudience, EXCLUDE_LABELS } = await import("../../components/compose/audience.ts");
const { guessEntry } = await import("../suppression/entries.ts");

const TZ = "America/New_York";
const at = (iso) => new Date(iso);
const clock = (d) => new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", minute: "2-digit", hour12: false }).format(d);

// --- expected send times ------------------------------------------------------------------------------

test("a day's batch is spread from the window's opening to its close, in list order", () => {
  // Wed 7:00 EST, nothing sent yet, 9 a day over 8-17: one an hour from 8.
  const times = expectedSendTimes({ now: at("2026-11-11T12:00:00Z"), tz: TZ, dailyLimit: 9, sentToday: 0, queued: 3 });
  assert.deepEqual(times.map(clock), ["Wed 08:00", "Wed 09:00", "Wed 10:00"]);
});

test("what doesn't fit today goes on the next weekday, and a weekend is skipped", () => {
  // Fri 16:00 EST, 2 a day, 1 sent: one more today, then Monday.
  const times = expectedSendTimes({ now: at("2026-11-13T21:00:00Z"), tz: TZ, dailyLimit: 2, sentToday: 1, queued: 3 });
  assert.deepEqual(times.map(clock), ["Fri 16:00", "Mon 08:00", "Mon 12:30"]);
});

test("behind schedule mid-window, the next ones are due now, never in the past", () => {
  const now = at("2026-11-11T19:00:00Z"); // Wed 14:00
  const times = expectedSendTimes({ now, tz: TZ, dailyLimit: 9, sentToday: 2, queued: 2 });
  assert.equal(times[0].getTime(), now.getTime());
  assert.equal(times[1].getTime(), now.getTime());
});

test("today's limit already reached: everything waits for the next window", () => {
  const times = expectedSendTimes({ now: at("2026-11-11T19:00:00Z"), tz: TZ, dailyLimit: 5, sentToday: 5, queued: 1 });
  assert.equal(clock(times[0]), "Thu 08:00");
});

test("a scheduled start and the team's own hours are respected", () => {
  const times = expectedSendTimes({ now: at("2026-11-11T12:00:00Z"), tz: TZ, window: { startHour: 10, endHour: 14 }, dailyLimit: 4, sentToday: 0, queued: 2, notBefore: at("2026-11-12T12:00:00Z") });
  assert.deepEqual(times.map(clock), ["Thu 10:00", "Thu 11:00"]);
});

test("emails past the campaign's own maximum are held, not given a time", () => {
  const times = expectedSendTimes({ now: at("2026-11-11T12:00:00Z"), tz: TZ, dailyLimit: 9, sentToday: 0, queued: 3, maxLeads: 12, firstEmailsSent: 10 });
  assert.equal(times[0] instanceof Date && times[1] instanceof Date, true);
  assert.equal(times[2], null);
});

test("expected times read as an estimate", () => {
  const now = at("2026-11-11T12:00:00Z");
  assert.equal(expectedWords(at("2026-11-11T15:07:00Z"), now, TZ), "today about 10:10 am");
  assert.equal(expectedWords(at("2026-11-12T13:00:00Z"), now, TZ), "tomorrow about 8 am");
  assert.equal(expectedWords(at("2026-11-16T13:00:00Z"), now, TZ), "Monday about 8 am");
  assert.equal(expectedWords(at("2026-11-11T12:01:00Z"), now, TZ), "any minute now");
});

// --- the status sentence with settings ---------------------------------------------------------------

const activity = (over = {}) => campaignActivity({ status: "sending", pending: 12, sentToday: 3, dailyLimit: 20, scheduledAt: null, followUpsWaiting: 0, now: at("2026-11-11T19:00:00Z"), tz: TZ, ...over });

test("the status sentence uses the team's hours when they are set", () => {
  assert.match(activity(), /the rest go out by 5 pm\.$/);
  assert.match(activity({ window: { startHour: 9, endHour: 19 } }), /the rest go out by 7 pm\.$/);
  // 14:00 is outside a 15-20 window: resting, next at 3 pm.
  assert.match(activity({ window: { startHour: 15, endHour: 20 } }), /^Resting outside sending hours\. 12 emails queued; the next go out today at 3 pm\.$/);
});

test("a campaign at its maximum says it is finishing, and what happens to the rest", () => {
  assert.equal(activity({ maxLeads: 50, firstEmailsSent: 50 }), "Finishing: it has emailed its maximum of 50 people. 12 emails still queued will not be sent and will be marked held back. To email them, duplicate the campaign.");
  assert.match(activity({ maxLeads: 50, firstEmailsSent: 49 }), /^Sending:/);
});

test("the bounce pause is explained in plain words", () => {
  assert.match(pauseReasonWords("Too many emails bounced: 2 of 20 (10%) could not be delivered. Check the addresses on this list before you resume."), /^Too many of its emails bounced/);
  assert.equal(pauseReasonWords(""), "Someone on the team paused it.");
});

test("a campaign's maximum and the AI's instructions are checked when saved", () => {
  const base = { accountId: "a", dailyLimit: 20, perMinute: 10, subject: "s", body: "b", followUp: null };
  assert.equal(validateSettings(base, 500).maxLeads, undefined);
  assert.equal(validateSettings({ ...base, maxLeads: null }, 500).maxLeads, null);
  assert.equal(validateSettings({ ...base, maxLeads: 40, agentNote: "  Offer the audit.  " }, 500).agentNote, "Offer the audit.");
  assert.match(validateSettings({ ...base, maxLeads: 0 }, 500), /between 1 and 5000/);
  assert.match(validateSettings({ ...base, maxLeads: 2.5 }, 500), /between 1 and 5000/);
  assert.match(validateSettings({ ...base, agentNote: "x".repeat(2001) }, 500), /under 2000 characters/);
});

// --- sending health in words ---------------------------------------------------------------------------

test("why sending stopped comes out as sentences, only for the checks that stopped it", () => {
  const evidence = {
    checks: [
      { check: "bounce_rate", ok: false, halts: true, sends: 40, failed: 2, bounced_after_send: 1 },
      { check: "mailbox_cap", ok: true, halts: false, count: 12, cap: 400 },
      { check: "suppressions", ok: false, halts: true, suppressed_pending: 2 },
      { check: "footer_address", ok: false, halts: false },
      { check: "something_new", ok: false, halts: true },
    ],
  };
  assert.deepEqual(haltReasons(evidence), [
    "Too many emails bounced: 3 of the last 40 could not be delivered.",
    "2 queued emails were addressed to people who unsubscribed or bounced.",
  ]);
  for (const bad of [null, undefined, "x", {}, { checks: "no" }]) assert.deepEqual(haltReasons(bad), []);
});

test("the domain's records: both DKIM keys must pass, and a failure says what is wrong", () => {
  const ok = dnsStatus({ dns_checked_at: "2026-12-03T10:00:00Z", dns_domain: "golaunchcontrol.com", dns: { spf: true, dmarc: true, "dkim-selector1": true, "dkim-selector2": true } });
  assert.equal(dnsSummary(ok), "SPF, DKIM and DMARC all pass for golaunchcontrol.com.");
  const bad = dnsStatus({
    dns_checked_at: "2026-12-03T10:00:00Z",
    dns_domain: "golaunchcontrol.com",
    dns: { spf: true, dmarc: false, "dkim-selector1": true, "dkim-selector2": false },
    dns_details: { dmarc: "No DMARC record at _dmarc.golaunchcontrol.com.", "dkim-selector2": "The DKIM record does not resolve." },
  });
  assert.deepEqual(bad.lines.map((l) => l.state), ["pass", "fail", "fail"]);
  assert.equal(bad.lines[1].detail, "The DKIM record does not resolve.");
  assert.equal(dnsSummary(bad), "DKIM and DMARC are not set up correctly for golaunchcontrol.com. Email may land in spam until it is fixed.");
  const unknown = dnsStatus({ dns_checked_at: "2026-12-03T10:00:00Z", dns_domain: "x.com", dns: { spf: null, dmarc: true, "dkim-selector1": true, "dkim-selector2": true } });
  assert.equal(dnsSummary(unknown), "SPF could not be checked for x.com last time. The rest pass.");
  assert.equal(dnsStatus(null).never, true);
  assert.equal(dnsSummary(dnsStatus(null)), "The domain's sending records have not been checked yet.");
});

test("the page says plainly that Microsoft 365 gives no complaint numbers", () => {
  assert.match(NO_COMPLAINT_FEED, /Microsoft 365 does not tell senders/);
  assert.match(NO_COMPLAINT_FEED, /Bounces and unsubscribes/);
  assert.equal(rateWords(3, 120), "3 of 120 (2.5%)");
  assert.equal(rateWords(0, 120), "0 of 120 (0%)");
  assert.equal(rateWords(2, 0), "2");
});

// --- the campaign wizard's browser copy ---------------------------------------------------------------

const NOW = Date.parse("2026-12-04T15:00:00Z");
const copy = (over = {}) => ({
  draftId: null,
  savedAt: NOW - 60_000,
  candidates: [{ email: "Dana@Acme.com ", leadId: null, values: { first_name: "Dana" }, origin: "Pasted list" }],
  overrides: ["dana@acme.com"],
  skipDays: 7,
  accountId: "acc-1",
  includeSignature: false,
  subject: "Idea for {{company}}",
  body: "Hi {{first_name}},",
  attachments: [],
  edits: { "dana@acme.com": { subject: "Just for Dana", body: "Hi Dana, a note only you get." } },
  dailyLimit: 30,
  followUp: { enabled: true, days: 5, subject: "", body: "Following up", more: [{ days: 7, subject: "", body: "Last one" }] },
  name: "December list",
  when: { mode: "schedule", date: "2026-12-08", time: "09:30" },
  ...over,
});

test("everything on the page survives a reload, per-recipient edits included", () => {
  const back = parseWizardDraft(packWizardDraft(copy()), null, NOW);
  assert.equal(back.candidates[0].email, "dana@acme.com");
  assert.deepEqual(back.edits, { "dana@acme.com": { subject: "Just for Dana", body: "Hi Dana, a note only you get." } });
  assert.deepEqual(back.followUp, copy().followUp);
  assert.deepEqual(back.when, copy().when);
  assert.equal(back.includeSignature, false);
  assert.equal(back.dailyLimit, 30);
  assert.equal(back.name, "December list");
});

test("each draft keeps its own copy, and a copy for another draft is never used", () => {
  assert.equal(wizardKey(null), "lc:new-campaign:new");
  assert.equal(wizardKey("abc"), "lc:new-campaign:abc");
  assert.equal(parseWizardDraft(packWizardDraft(copy({ draftId: "abc" })), null, NOW), null);
  assert.equal(parseWizardDraft(packWizardDraft(copy()), "abc", NOW), null);
});

test("a stale, empty, future-dated or broken copy is not brought back", () => {
  assert.equal(parseWizardDraft(packWizardDraft(copy({ savedAt: NOW - WIZARD_DRAFT_MAX_AGE_MS - 1 })), null, NOW), null);
  assert.equal(parseWizardDraft(packWizardDraft(copy({ savedAt: NOW + 3_600_000 })), null, NOW), null);
  assert.equal(parseWizardDraft(packWizardDraft(copy({ candidates: [], subject: " ", body: "", edits: {} })), null, NOW), null);
  for (const raw of [null, "", "{", "[]", '{"v":99}', '"text"']) assert.equal(parseWizardDraft(raw, null, NOW), null);
  assert.equal(wizardHasWork({ candidates: [], subject: "", body: "x", edits: {}, attachments: [] }), true);
});

test("what comes back from storage is cleaned, never trusted", () => {
  const dirty = JSON.stringify({
    v: 1,
    draftId: null,
    savedAt: NOW,
    candidates: [{ email: "ok@x.com", leadId: "not-a-uuid", values: { a: 1, b: "two" }, origin: 5 }, "junk", { email: "" }],
    overrides: [1, "k"],
    skipDays: -4,
    dailyLimit: 100000,
    subject: "s".repeat(500),
    body: "hello",
    edits: { "ok@x.com": { subject: 7, body: "b" }, bad: "x" },
    followUp: { enabled: "yes", days: 900, more: [1, 2, 3, 4] },
    when: { mode: "schedule", date: 20261208, time: "09:30:00" },
  });
  const back = parseWizardDraft(dirty, null, NOW);
  assert.deepEqual(back.candidates, [{ email: "ok@x.com", leadId: null, values: { b: "two" }, origin: "" }]);
  assert.deepEqual(back.overrides, ["k"]);
  assert.equal(back.skipDays, 0);
  assert.equal(back.dailyLimit, 20);
  assert.equal(back.subject.length, 200);
  assert.deepEqual(back.edits, { "ok@x.com": { body: "b" } });
  assert.equal(back.followUp.enabled, false);
  assert.equal(back.followUp.days, 4);
  assert.equal(back.followUp.more.length, 2);
  assert.deepEqual(back.when, { mode: "schedule", date: "", time: "09:30" });
});

// --- "already has an email waiting" in the composer --------------------------------------------------------

test("someone with an email already waiting is left out, with the reason, and can't be forced back in", () => {
  const queued = new Map([["dana@acme.com", 'Already queued in the campaign "Autumn batch"']]);
  const candidates = [
    { email: "Dana@Acme.com", leadId: null, values: {}, origin: "Pasted list" },
    { email: "sam@other.com", leadId: null, values: {}, origin: "Pasted list" },
  ];
  const { included, excluded } = evaluateAudience(candidates, buildContext([], [], 0, ["dana@acme.com"], Date.now(), new Map(), queued));
  assert.deepEqual(included.map((r) => r.email), ["sam@other.com"]);
  assert.equal(excluded[0].excluded, "queued");
  assert.equal(excluded[0].detail, 'Already queued in the campaign "Autumn batch"');
  assert.equal(EXCLUDE_LABELS.queued.overridable, false);
  // No queue information passed: nobody is left out for it (older callers).
  assert.equal(evaluateAudience(candidates, buildContext([], [], 0, [])).included.length, 2);
});

// --- a campaign's own leave-out list --------------------------------------------------------------------

test("a typed line becomes an address, a website or a company", () => {
  assert.deepEqual(guessEntry(" Dana@Acme.com ")?.kind, "email");
  assert.equal(guessEntry("Dana@Acme.com").value, "dana@acme.com");
  assert.deepEqual([guessEntry("https://www.Acme.com/about").kind, guessEntry("https://www.Acme.com/about").value], ["domain", "acme.com"]);
  assert.deepEqual([guessEntry("acme.co.uk").kind, guessEntry("acme.co.uk").value], ["domain", "acme.co.uk"]);
  assert.deepEqual([guessEntry("Acme Racing, LLC").kind, guessEntry("Acme Racing, LLC").value], ["company", "acmeracing"]);
  assert.equal(guessEntry("gmail.com"), null); // a shared mail provider would block strangers
  assert.equal(guessEntry("not an email@"), null);
  assert.equal(guessEntry("   "), null);
});
