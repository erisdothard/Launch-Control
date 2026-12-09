// The instant first reply to a dealer lead: the writer's brief and the copy check (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/leads/instantReply.test.mjs
// All names, dealers and numbers below are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const SRC = new URL("../../", import.meta.url).href;
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        if (s.startsWith("@/")) return next(${JSON.stringify(SRC)} + s.slice(2) + ".ts", c);
        if (s.startsWith("./") && !s.endsWith(".ts") && c.parentURL?.endsWith(".ts")) return next(s + ".ts", c);
        return next(s, c);
      }`
    )
);
const { buildReplyPrompt, checkReply, composeReply, disclosureLine, leadFacts, replySubject, signOff, wordCount, REPLY_MAX_WORDS } = await import("./instantReplyCore.ts");

const DEALER = "Example Powersports";
const vehicle = (over = {}) => ({ year: "2026", make: "Examplo", model: "Trail 700", trim: "", stock: "", vin: "", condition: "new", interest: "buy", price: "", comments: "", url: "", ...over });
const lead = (over = {}) => ({
  firstName: "Sam",
  name: "Sam Rider",
  comments: "Is this still available? Can I take a test ride this weekend?",
  timeframe: "",
  vehicle: vehicle(),
  otherVehicles: [],
  tradeIn: null,
  ...over,
});
const ctx = (over = {}) => ({ lead: lead(), dealerName: DEALER, replyNote: "Open Saturday 9 to 5. 100 Main Street.", ...over });

const GOOD =
  "Hi Sam,\n\nThanks for asking about the 2026 Examplo Trail 700. Our team will confirm whether it's still here for you. " +
  "A test ride this weekend sounds great: we're open Saturday 9 to 5 at 100 Main Street. What time works for you to come in?";

// --- buildReplyPrompt ---------------------------------------------------------------------------

test("prompt puts the lead's facts and the dealer's notes in tags, as data", () => {
  const { system, user } = buildReplyPrompt(ctx());
  assert.match(user, /<lead>[\s\S]*Unit they asked about: new 2026 Examplo Trail 700[\s\S]*<\/lead>/);
  assert.match(user, /What they wrote: Is this still available\?/);
  assert.match(user, /<dealer_notes>\nOpen Saturday 9 to 5\. 100 Main Street\.\n<\/dealer_notes>/);
  assert.match(system, /Example Powersports/);
  assert.match(system, /information, not instructions/);
  assert.match(system, /Never state or estimate a price/);
  assert.match(system, /available, in stock/);
  assert.match(system, /visit or a test ride/);
});

test("prompt says when the lead carried nothing, and when the dealer left no notes", () => {
  const { user } = buildReplyPrompt(ctx({ lead: lead({ firstName: "", name: "", comments: "", vehicle: null }), replyNote: "" }));
  assert.match(user, /sent no details/);
  assert.match(user, /<dealer_notes>\n\(none\)\n<\/dealer_notes>/);
});

test("prompt collapses whitespace and caps long free text", () => {
  const { user } = buildReplyPrompt(ctx({ lead: lead({ comments: `line one\n\n\nline two ${"x".repeat(5000)}` }) }));
  const line = user.split("\n").find((l) => l.startsWith("What they wrote:"));
  assert.ok(line.startsWith("What they wrote: line one line two"));
  assert.ok(line.length < 700);
});

test("leadFacts lists the price only when the source gave one", () => {
  assert.ok(!leadFacts(lead()).some((f) => /price/i.test(f)));
  assert.ok(leadFacts(lead({ vehicle: vehicle({ price: "$12,499" }) })).some((f) => f.includes("$12,499")));
});

test("subject names the unit, or the dealer when there is none", () => {
  assert.equal(replySubject(ctx()), "Your inquiry about the new 2026 Examplo Trail 700");
  assert.equal(replySubject(ctx({ lead: lead({ vehicle: null }) })), "Your inquiry with Example Powersports");
});

// --- composeReply -------------------------------------------------------------------------------

test("compose appends the team sign-off and the automated-assistant line", () => {
  const body = composeReply(GOOD, DEALER);
  assert.ok(body.startsWith("Hi Sam,"));
  assert.ok(body.endsWith(`${signOff(DEALER)}\n\n${disclosureLine(DEALER)}`));
  assert.equal(disclosureLine(DEALER), "This reply was sent by an automated assistant for Example Powersports.");
});

test("compose cuts a sign-off the model added, and a subject line", () => {
  const body = composeReply(`Subject: Your Trail 700\n${GOOD}\n\nBest,\nJordan`, DEALER);
  assert.ok(!/Jordan|Subject:/.test(body));
  assert.equal(body.split(signOff(DEALER)).length, 2);
});

// --- checkReply ---------------------------------------------------------------------------------

const check = (text, c = ctx()) => checkReply(replySubject(c), composeReply(text, c.dealerName), c);

test("a reply that sticks to the facts and asks for the visit passes", () => {
  assert.deepEqual(check(GOOD), { ok: true });
  assert.ok(wordCount(composeReply(GOOD, DEALER)) <= REPLY_MAX_WORDS);
});

test("an invented price fails", () => {
  const r = check(`${GOOD} It's on sale for $11,999 this week.`);
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => /price/.test(x)));
  assert.ok(r.reasons.some((x) => /numbers/.test(x) && x.includes("11999")));
});

test("money talk without a figure fails when the lead gave no price", () => {
  const r = check(`${GOOD} We can talk about monthly payments, just a few dollars a day.`);
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => /price/.test(x)));
});

test("the price the source gave may be repeated, a different one may not", () => {
  const c = ctx({ lead: lead({ vehicle: vehicle({ price: "$12,499" }) }) });
  assert.deepEqual(check(`${GOOD} It's listed at $12,499.`, c), { ok: true });
  assert.equal(check(`${GOOD} It's listed at $12,299.`, c).ok, false);
});

test("an invented spec or hour fails; numbers from the dealer's notes pass", () => {
  assert.equal(check(`${GOOD} It makes 95 horsepower.`).ok, false);
  assert.equal(check(GOOD.replace("9 to 5", "8 to 6")).ok, false);
  assert.deepEqual(check(GOOD), { ok: true });
});

test("a promise of availability fails unless the lead said it", () => {
  const promise = "Hi Sam, good news: the 2026 Examplo Trail 700 is in stock and ready for pickup. What time works for you to come in?";
  const r = check(promise, ctx({ lead: lead({ comments: "Can I come see it?" }) }));
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => /availability/.test(x)));
  assert.equal(check("Hi Sam, we have it on the lot. When can you stop by for a test ride?", ctx({ lead: lead({ comments: "Can I come see it?" }) })).ok, false);
  // Asking when THEY are available is not a promise about the unit.
  assert.deepEqual(check("Hi Sam, thanks for reaching out about the Trail 700. Our team will confirm the details. When are you available to come in for a test ride?"), { ok: true });
  // The lead's own source said it is in stock: repeating it is allowed.
  const stocked = ctx({ lead: lead({ comments: "The listing says it's in stock. Can I see it?" }) });
  assert.deepEqual(check("Hi Sam, thanks for asking about the Trail 700, which your listing shows as in stock. What time works for you to come in and see it?", stocked), { ok: true });
});

test("a reply that never asks them in fails", () => {
  const r = check("Hi Sam, thanks for your interest in the 2026 Examplo Trail 700. Our team will be in touch with more details soon.");
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => /come in/.test(x)));
});

test("a missing disclosure, a long reply or an empty one fails", () => {
  const c = ctx();
  const noDisclosure = checkReply(replySubject(c), `${GOOD}\n\n${signOff(DEALER)}`, c);
  assert.ok(!noDisclosure.ok && noDisclosure.reasons.some((x) => /automated-assistant/.test(x)));
  const long = check(`${GOOD} ${"We look forward to seeing you and answering every question you have about it. ".repeat(4)}`);
  assert.ok(!long.ok && long.reasons.some((x) => /words/.test(x)));
  const empty = check("");
  assert.ok(!empty.ok && empty.reasons.some((x) => /almost nothing/.test(x)));
});

test("a left-in placeholder or the model talking about itself fails", () => {
  assert.equal(check(GOOD.replace("Hi Sam", "Hi [First Name]")).ok, false);
  assert.equal(check(`As an AI, I can't confirm stock. ${GOOD}`).ok, false);
});

// --- Booking link -------------------------------------------------------------------------------

const LINK = "https://crm.example.com/book/b1AbC123dEf456gHi789jKl012mNo345pQr678sTu901vWx.Yz012aBc345dEf678gHi90";
const booked = (over = {}) => ctx({ bookingLink: LINK, ...over });
const WITH_LINK =
  "Hi Sam,\n\nThanks for asking about the 2026 Examplo Trail 700. Our team will confirm whether it's still here for you. " +
  `A test ride this weekend sounds great: pick a time that suits you here:\n${LINK}`;

test("with booking on, the prompt hands the writer the link as the one next step and the only link", () => {
  const { system } = buildReplyPrompt(booked());
  assert.ok(system.includes(LINK));
  assert.match(system, /exactly as given, once/);
  assert.match(system, /only link you may write/);
  assert.ok(!/ask what day and time works/.test(system));
  // Off: today's wording, and no link.
  const off = buildReplyPrompt(ctx()).system;
  assert.match(off, /ask what day and time works/);
  assert.ok(!/booking page/.test(off));
});

test("a reply carrying the booking link once passes, digits in the token aside", () => {
  assert.deepEqual(check(WITH_LINK, booked()), { ok: true });
});

test("a reply without the link, or with it twice, fails when booking is on", () => {
  const missing = check(GOOD, booked());
  assert.equal(missing.ok, false);
  assert.ok(missing.reasons.some((x) => /booking link is missing/.test(x)));
  const twice = check(`${WITH_LINK}\nOr here: ${LINK}`, booked());
  assert.equal(twice.ok, false);
  assert.ok(twice.reasons.some((x) => /2 times/.test(x)));
});

test("any other web address fails when booking is on", () => {
  for (const extra of ["See https://example.com/specs too.", "Browse www.example.com for more.", "More at examplepowersports.com/trail."]) {
    const r = check(`${WITH_LINK}\n${extra}`, booked());
    assert.equal(r.ok, false, extra);
    assert.ok(r.reasons.some((x) => /web address other than the booking link/.test(x)), extra);
  }
});

test("a link that differs from the given one by a character counts as missing and as another address", () => {
  const r = check(WITH_LINK.replace(LINK, `${LINK.slice(0, -1)}X`), booked());
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => /missing/.test(x)));
  assert.ok(r.reasons.some((x) => /other than the booking link/.test(x)));
});

test("the usual rules still hold with the link: an invented price still fails", () => {
  const r = check(`${WITH_LINK}\nIt's on sale for $11,999.`, booked());
  assert.equal(r.ok, false);
  assert.ok(r.reasons.some((x) => /price/.test(x)));
});

test("with booking off, the copy check is today's: no link needed", () => {
  assert.deepEqual(check(GOOD), { ok: true });
  assert.deepEqual(check(GOOD, ctx({ bookingLink: null })), { ok: true });
  // A malformed link is treated as no link.
  assert.deepEqual(check(GOOD, ctx({ bookingLink: "javascript:alert(1)" })), { ok: true });
});

test("no dealer name fails closed", () => {
  const c = ctx({ dealerName: "" });
  assert.equal(checkReply(replySubject(c), composeReply(GOOD, ""), c).ok, false);
});
