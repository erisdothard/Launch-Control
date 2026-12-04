// Sending limits as settings: each address's daily limit and gradual increase, the sending window,
// the unsubscribe footer's single wording, and referral reading.
// Run: node --experimental-strip-types --test src/lib/email/sendLimits.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { capForDay, capWords, DEFAULT_MAILBOX_DAILY_CAP, mailboxLimits, rampOn, validateMailboxLimits } from "./mailboxCap.ts";
import { cleanSendWindow, hourWords, SEND_WINDOW, sendWindowProgress } from "./sendWindow.ts";
import { SHOW_UNSUBSCRIBE_FOOTER, UNSUBSCRIBE_FOOTER_WORDING, unsubscribeFooterLine } from "./unsubscribe.ts";
import { ownWords, referralFromReply } from "../replies/referral.ts";

const TZ = "America/New_York";

// --- per-address daily limit --------------------------------------------------------------------------

test("an address with nothing stored keeps the limit the sender always used: 40, no increase", () => {
  assert.equal(DEFAULT_MAILBOX_DAILY_CAP, 40);
  for (const row of [null, undefined, {}, { daily_cap: null }, { daily_cap: 0 }, { daily_cap: "80" }, { daily_cap: 99999 }]) {
    const l = mailboxLimits(row);
    assert.equal(l.dailyCap, 40);
    assert.equal(rampOn(l), false);
    assert.equal(capForDay(l, "2026-12-04"), 40);
  }
});

test("a stored limit is used as it is", () => {
  assert.equal(capForDay(mailboxLimits({ daily_cap: 25 }), "2026-12-04"), 25);
});

test("the gradual increase is off unless all four numbers are set", () => {
  const partial = mailboxLimits({ daily_cap: 60, ramp_start: 10, ramp_step: 5, ramp_every_days: 7 });
  assert.equal(rampOn(partial), false);
  assert.equal(capForDay(partial, "2026-12-04"), 60);
});

test("the gradual increase starts low, steps up, and never passes the daily limit", () => {
  const l = mailboxLimits({ daily_cap: 30, ramp_start: 10, ramp_step: 5, ramp_every_days: 7, ramp_started_on: "2026-12-01" });
  assert.equal(rampOn(l), true);
  assert.equal(capForDay(l, "2026-12-01"), 10);
  assert.equal(capForDay(l, "2026-12-07"), 10);
  assert.equal(capForDay(l, "2026-12-08"), 15);
  assert.equal(capForDay(l, "2026-12-22"), 25);
  assert.equal(capForDay(l, "2027-03-01"), 30);
  assert.equal(capForDay(l, "2026-11-20"), 10); // a start day still ahead counts as the start
});

test("a start above the daily limit can't lift it", () => {
  const l = mailboxLimits({ daily_cap: 20, ramp_start: 50, ramp_step: 5, ramp_every_days: 1, ramp_started_on: "2026-12-01" });
  assert.equal(capForDay(l, "2026-12-04"), 20);
});

test("the limit reads as a sentence", () => {
  assert.equal(capWords(mailboxLimits({ daily_cap: 40 }), "2026-12-04"), "Up to 40 campaign emails a day.");
  const l = mailboxLimits({ daily_cap: 30, ramp_start: 10, ramp_step: 5, ramp_every_days: 7, ramp_started_on: "2026-12-01" });
  assert.equal(capWords(l, "2026-12-04"), "Up to 10 campaign emails today, rising by 5 every 7 days until it reaches 30.");
  assert.match(capWords(l, "2027-03-01"), /reached its top/);
});

test("limits from Settings are checked, with a sentence for each problem", () => {
  assert.deepEqual(validateMailboxLimits({ dailyCap: 50, ramp: null }, "2026-12-04"), { dailyCap: 50, rampStart: null, rampStep: null, rampEveryDays: null, rampStartedOn: null });
  assert.deepEqual(validateMailboxLimits({ dailyCap: 50, ramp: { start: 10, step: 5, everyDays: 7 } }, "2026-12-04"), { dailyCap: 50, rampStart: 10, rampStep: 5, rampEveryDays: 7, rampStartedOn: "2026-12-04" });
  assert.equal(validateMailboxLimits({ dailyCap: 50, ramp: { start: 10, step: 5, everyDays: 7, startedOn: "2026-11-01" } }, "2026-12-04").rampStartedOn, "2026-11-01");
  assert.match(validateMailboxLimits({ dailyCap: 0 }, "2026-12-04"), /between 1 and 2000/);
  assert.match(validateMailboxLimits({ dailyCap: 5000 }, "2026-12-04"), /between 1 and 2000/);
  assert.match(validateMailboxLimits({ dailyCap: 20, ramp: { start: 30, step: 5, everyDays: 7 } }, "2026-12-04"), /between 1 and the daily limit of 20/);
  assert.match(validateMailboxLimits({ dailyCap: 20, ramp: { start: 5, step: 0, everyDays: 7 } }, "2026-12-04"), /1 to 500/);
  assert.match(validateMailboxLimits({ dailyCap: 20, ramp: { start: 5, step: 5, everyDays: 0 } }, "2026-12-04"), /1 to 90 days/);
});

// --- sending window -------------------------------------------------------------------------------------

test("with nothing stored the window is still 8 to 5", () => {
  assert.deepEqual(SEND_WINDOW, { startHour: 8, endHour: 17 });
  for (const [a, b] of [[undefined, undefined], [null, null], ["8", "17"], [17, 8], [9, 9], [-1, 12], [8, 25], [8.5, 17]]) {
    assert.deepEqual(cleanSendWindow(a, b), SEND_WINDOW);
  }
  assert.deepEqual(cleanSendWindow(9, 18), { startHour: 9, endHour: 18 });
  assert.deepEqual(cleanSendWindow(0, 24), { startHour: 0, endHour: 24 });
});

test("a window from Settings moves the hours; weekends still never send", () => {
  const late = { startHour: 10, endHour: 20 };
  assert.equal(sendWindowProgress(new Date("2026-11-11T14:00:00Z"), TZ, late), null); // Wed 9:00 EST
  assert.equal(sendWindowProgress(new Date("2026-11-11T15:00:00Z"), TZ, late), 0); // Wed 10:00
  assert.equal(sendWindowProgress(new Date("2026-11-11T20:00:00Z"), TZ, late), 0.5); // Wed 15:00
  assert.equal(sendWindowProgress(new Date("2026-11-12T00:59:00Z"), TZ, late) > 0.99, true); // Wed 19:59
  assert.equal(sendWindowProgress(new Date("2026-11-12T01:00:00Z"), TZ, late), null); // Wed 20:00
  assert.equal(sendWindowProgress(new Date("2026-11-14T17:00:00Z"), TZ, { startHour: 0, endHour: 24 }), null); // Saturday
  // No window passed: the default, exactly as before.
  assert.equal(sendWindowProgress(new Date("2026-11-11T13:00:00Z"), TZ), 0);
});

test("hours read the way people say them", () => {
  assert.deepEqual([0, 8, 12, 17, 24].map(hourWords), ["midnight", "8 am", "noon", "5 pm", "midnight"]);
});

// --- unsubscribe footer: one constant, still off -----------------------------------------------------------

test("the visible unsubscribe footer is still off, and its wording is one constant", () => {
  assert.equal(SHOW_UNSUBSCRIBE_FOOTER, false);
  assert.match(UNSUBSCRIBE_FOOTER_WORDING, /\{link\}/);
  assert.equal(unsubscribeFooterLine("https://crm.example/u?t=abc"), null);
  assert.equal(unsubscribeFooterLine("https://crm.example/u?t=abc", true), "If you'd rather not hear from us, you can unsubscribe here: https://crm.example/u?t=abc");
  assert.equal(unsubscribeFooterLine("https://x.test/u", true, "Unsubscribe"), "Unsubscribe https://x.test/u");
  assert.equal(unsubscribeFooterLine("  ", true), null);
});

// --- referral reading ---------------------------------------------------------------------------------

test("a reply that names one other person by address gives that person", () => {
  const r = referralFromReply("Not me, sorry. Please talk to Dana Cole, dana@summitkarting.com.\n\nThanks,\nMike", "mike@summitkarting.com", ["maxwell@golaunchcontrol.com"]);
  assert.deepEqual(r, { email: "dana@summitkarting.com", name: "Dana Cole" });
  assert.deepEqual(referralFromReply("Try Dana Cole <Dana@SummitKarting.com>", "mike@summitkarting.com"), { email: "dana@summitkarting.com", name: "Dana Cole" });
});

test("no address, the sender's own, ours, or two candidates: nobody is guessed", () => {
  assert.equal(referralFromReply("Talk to Dana in marketing.", "mike@x.com"), null);
  assert.equal(referralFromReply("Reach me at mike@x.com instead.", "mike@x.com"), null);
  assert.equal(referralFromReply("I copied maxwell@golaunchcontrol.com.", "mike@x.com", ["Maxwell@GoLaunchControl.com"]), null);
  assert.equal(referralFromReply("Try dana@x.com or sam@x.com.", "mike@x.com"), null);
});

test("an address with no clear name still comes back, with an empty name", () => {
  assert.deepEqual(referralFromReply("the right inbox is bookings@summitkarting.com", "mike@x.com"), { email: "bookings@summitkarting.com", name: "" });
  assert.deepEqual(referralFromReply("Please email bookings@summitkarting.com", "mike@x.com"), { email: "bookings@summitkarting.com", name: "" });
});

test("only their own words are read, never the quoted email underneath", () => {
  const body = "Dana handles this: dana@x.com\n\nOn Tue, Dec 1, 2026 at 9:00 AM Max <maxwell@golaunchcontrol.com> wrote:\n> Hi Mike, cc sam@other.com";
  assert.equal(ownWords(body).includes("sam@other.com"), false);
  assert.equal(referralFromReply(body, "mike@x.com").email, "dana@x.com");
});
