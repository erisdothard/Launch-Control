// Unit tests for the campaign review rules (send only what was approved, plain-words status, settings).
// Run: node --experimental-strip-types --test src/lib/campaigns/review.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// review.ts imports "@/lib/..." (the tsconfig alias); map it to src/ for plain node.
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
const {
  splitForSend,
  heldDraftName,
  nextSendStart,
  nextWindowAfterToday,
  whenWords,
  sendConfirmText,
  pauseReasonWords,
  campaignActivity,
  validateSettings,
  followUpCount,
  CHANGED_SINCE_READ,
  resumeMessage,
} = await import("./review.ts");

const TZ = "America/Chicago";
const row = (id, extra = {}) => ({ id, subject: `S ${id}`, body: `B ${id}`, approved: false, rewriting: false, ...extra });
const shown = (r) => ({ id: r.id, subject: r.subject, body: r.body });

test("only the approved emails the page showed go; the rest are held", () => {
  const pending = [row("a", { approved: true }), row("b"), row("c", { approved: true }), row("d", { rewriting: true })];
  const out = splitForSend(pending, [shown(pending[0]), shown(pending[2])]);
  assert.deepEqual(out, { ok: true, approved: ["a", "c"], held: ["b", "d"] });
});

test("everything approved: nothing is held", () => {
  const pending = [row("a", { approved: true }), row("b", { approved: true })];
  assert.deepEqual(splitForSend(pending, pending.map(shown)), { ok: true, approved: ["a", "b"], held: [] });
});

test("an approved email edited since the page read it refuses the send", () => {
  const pending = [row("a", { approved: true, body: "new words" })];
  const out = splitForSend(pending, [{ id: "a", subject: "S a", body: "B a" }]);
  assert.deepEqual(out, { ok: false, error: CHANGED_SINCE_READ });
});

test("an email approved elsewhere (another tab, the AI) since the page read it refuses the send", () => {
  const pending = [row("a", { approved: true }), row("b", { approved: true })];
  assert.equal(splitForSend(pending, [shown(pending[0])]).ok, false);
});

test("an email the page showed as approved but is no longer approved refuses the send", () => {
  const pending = [row("a", { approved: true }), row("b")];
  assert.equal(splitForSend(pending, [shown(pending[0]), shown(pending[1])]).ok, false);
});

test("an approved email being rewritten never goes", () => {
  const pending = [row("a", { approved: true, rewriting: true })];
  assert.equal(splitForSend(pending, [shown(pending[0])]).ok, false);
});

test("nothing approved: refused with a plain reason", () => {
  const out = splitForSend([row("a")], []);
  assert.equal(out.ok, false);
  assert.match(out.error, /Approve at least one/);
});

test("duplicate ids in what was shown refuse the send", () => {
  const pending = [row("a", { approved: true })];
  assert.equal(splitForSend(pending, [shown(pending[0]), shown(pending[0])]).ok, false);
});

test("the held draft's name gets the suffix once", () => {
  assert.equal(heldDraftName("Spring list"), "Spring list · not yet approved");
  assert.equal(heldDraftName("Spring list · not yet approved"), "Spring list · not yet approved");
  assert.equal(heldDraftName(""), "Untitled campaign · not yet approved");
});

// 2026-12-02 is a Wednesday. Chicago is UTC-6 in December.
const at = (iso) => new Date(iso);

test("inside the window the next send is now", () => {
  const now = at("2026-12-02T16:00:00Z"); // 10 am
  assert.equal(nextSendStart(now, TZ).getTime(), now.getTime());
  assert.equal(whenWords(nextSendStart(now, TZ), now, TZ), "now");
});

test("after hours the next send is 8 am the next weekday", () => {
  const now = at("2026-12-02T23:30:00Z"); // 5:30 pm Wed
  const next = nextSendStart(now, TZ);
  assert.equal(next.toISOString(), "2026-12-03T14:00:00.000Z");
  assert.equal(whenWords(next, now, TZ), "tomorrow at 8 am");
});

test("Friday evening waits for Monday", () => {
  const now = at("2026-12-05T00:30:00Z"); // 6:30 pm Fri Dec 4
  const next = nextSendStart(now, TZ);
  assert.equal(next.toISOString(), "2026-12-07T14:00:00.000Z");
  assert.equal(whenWords(next, now, TZ), "Monday at 8 am");
});

test("early morning starts today at 8 am", () => {
  const now = at("2026-12-02T12:10:00Z"); // 6:10 am
  assert.equal(whenWords(nextSendStart(now, TZ), now, TZ), "today at 8 am");
});

test("done for today means the next window, not now", () => {
  const now = at("2026-12-02T16:00:00Z"); // 10 am Wed
  assert.equal(nextWindowAfterToday(now, TZ).toISOString(), "2026-12-03T14:00:00.000Z");
});

test("the confirm sentence says what goes and what stays", () => {
  assert.equal(
    sendConfirmText({ approved: 18, held: 2, dailyLimit: 20, start: "tomorrow at 8 am" }),
    "18 approved emails go out at 20 a weekday, starting tomorrow at 8 am. 2 not approved stay in a draft for later."
  );
  assert.equal(sendConfirmText({ approved: 1, held: 0, dailyLimit: 20, start: "now" }), "1 approved email goes out at 20 a weekday, starting now.");
});

test("pause reasons read as plain words", () => {
  assert.equal(pauseReasonWords(null), "Someone on the team paused it.");
  assert.match(pauseReasonWords("maxwell@x.com has sent 40 emails in the last 24 hours, its daily limit."), /daily sending limit/);
  assert.match(pauseReasonWords("421 4.7.0 Try again later, closing connection"), /slow down/);
  assert.match(pauseReasonWords("550 5.7.1 Message rejected as spam"), /refused to send/);
  assert.match(pauseReasonWords("something odd"), /problem with the sending mailbox/);
});

const base = { pending: 14, sentToday: 6, dailyLimit: 20, scheduledAt: null, followUpsWaiting: 0, tz: TZ };

test("sending inside hours says how many of today's are out", () => {
  assert.equal(
    campaignActivity({ ...base, status: "sending", now: at("2026-12-02T16:00:00Z") }),
    "Sending: 6 of today's 20 are out; the rest go out by 5 pm."
  );
});

test("sending outside hours says when it starts again", () => {
  assert.equal(
    campaignActivity({ ...base, status: "sending", now: at("2026-12-02T23:30:00Z") }),
    "Resting outside sending hours. 14 emails queued; the next go out tomorrow at 8 am."
  );
});

test("a day's batch done says so", () => {
  assert.match(campaignActivity({ ...base, sentToday: 20, status: "sending", now: at("2026-12-02T16:00:00Z") }), /^Done for today: 20 went out\. 14 emails queued; the next go out tomorrow at 8 am\.$/);
});

test("paused, scheduled and finished campaigns", () => {
  const now = at("2026-12-02T16:00:00Z");
  assert.equal(campaignActivity({ ...base, status: "paused", now }), "Paused with 14 emails queued. Nothing goes out until you resume.");
  assert.equal(campaignActivity({ ...base, status: "scheduled", now }), "Starting: the first emails go out now.");
  assert.equal(campaignActivity({ ...base, status: "scheduled", scheduledAt: "2026-12-04T15:30:00Z", now }), "Scheduled: the first emails go out Friday at 9:30 am.");
  assert.equal(campaignActivity({ ...base, pending: 0, followUpsWaiting: 3, status: "sent", now }), "Finished. Follow-ups still go to 3 people who haven't replied.");
});

const settings = (extra = {}) => ({ accountId: "acc", dailyLimit: 20, perMinute: 10, includeSignature: true, subject: "Hi", body: "Hello", followUp: null, ...extra });

test("valid settings come back clean", () => {
  const v = validateSettings(settings({ subject: " Hi\nthere ", followUp: { days: 4, subject: "", body: " Again ", more: [{ days: 5, subject: "x", body: "Last" }] } }), 40);
  assert.deepEqual(v, {
    accountId: "acc", dailyLimit: 20, perMinute: 10, includeSignature: true, subject: "Hi there", body: "Hello",
    followUp: { days: 4, subject: "", body: "Again", more: [{ days: 5, subject: "x", body: "Last" }] },
  });
});

test("settings out of range say what to fix", () => {
  assert.match(validateSettings(settings({ dailyLimit: 41 }), 40), /between 1 and 40/);
  assert.match(validateSettings(settings({ perMinute: 0 }), 40), /Pace/);
  assert.match(validateSettings(settings({ accountId: "" }), 40), /who it's from/);
  assert.match(validateSettings(settings({ body: "  " }), 40), /Write the message/);
  assert.match(validateSettings(settings({ followUp: { days: 4, subject: "", body: "" } }), 40), /follow-up message/);
  assert.match(validateSettings(settings({ followUp: { days: 0, subject: "", body: "x" } }), 40), /1 to 60/);
  assert.match(validateSettings(settings({ followUp: { days: 4, subject: "", body: "x", more: [{}, {}, {}] } }), 40), /Up to 3/);
  assert.match(validateSettings(settings({ followUp: { days: 4, subject: "", body: "x", more: [{ days: 3, body: "" }] } }), 40), /follow-up 2/);
  assert.match(validateSettings(null, 40), /who it's from/);
});

test("follow-up count matches the sender", () => {
  assert.equal(followUpCount({ followUpAfterDays: 4, followUpBody: "x", moreCount: 2 }), 3);
  assert.equal(followUpCount({ followUpAfterDays: null, followUpBody: "x", moreCount: 2 }), 0);
  assert.equal(followUpCount({ followUpAfterDays: 4, followUpBody: " ", moreCount: 0 }), 0);
});

test("resume says what the re-check took off", () => {
  assert.equal(resumeMessage({ taken: [], followUpsStopped: [] }), "Resumed. Everyone still queued passed the do-not-contact checks.");
  assert.equal(
    resumeMessage({ taken: [{ reason: "Unsubscribed" }, { reason: "Existing relationship (Acme): not a cold email" }, { reason: "Unsubscribed" }], followUpsStopped: [{ reason: "Bounced before" }] }),
    "Resumed. 3 queued emails were taken off: Unsubscribed (2); Existing relationship (Acme): not a cold email. Follow-ups stopped for 1 person: Bounced before."
  );
});
