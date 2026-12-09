// Texting rules (dealer product, step 4): opt-out words, quiet hours (Florida, Oklahoma, daylight
// saving), the 3-a-day cap, the consent gate, Twilio signature checks, and what a text must say.
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/sms/sms.test.mjs
// All names, dealers and numbers below are fictional (555 numbers, made-up dealers).
import { test } from "node:test";
import assert from "node:assert/strict";
import { register, createRequire } from "node:module";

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
const core = await import("./core.ts");
const qh = await import("./quietHours.ts");
const codes = await import("./areaCodes.ts");
const sig = await import("./signature.ts");
const wording = await import("./consentWording.ts");
const source = await import("./sourceConsent.ts");
const settings = await import("./settingsCheck.ts");
// Twilio's official Node SDK, as the reference for the signature algorithm (dev dependency only).
const twilioWebhooks = createRequire(import.meta.url)("twilio/lib/webhooks/webhooks.js");

const at = (iso) => new Date(iso);

// --- Opt-out, HELP, START -------------------------------------------------------------------------

test("each of the seven FCC opt-out words, any case, as the whole message", () => {
  for (const w of ["stop", "quit", "end", "revoke", "opt out", "cancel", "unsubscribe"]) {
    assert.equal(core.optOutWord(w), w);
    assert.equal(core.optOutWord(w.toUpperCase()), w);
    assert.equal(core.optOutWord(` ${w[0].toUpperCase()}${w.slice(1)}. `), w);
  }
});

test("opt-out spellings and punctuation", () => {
  assert.equal(core.optOutWord("OPT-OUT"), "opt out");
  assert.equal(core.optOutWord("optout"), "opt out");
  assert.equal(core.optOutWord("Opt   Out!!"), "opt out");
  assert.equal(core.optOutWord("STOPALL"), "stop");
  assert.equal(core.optOutWord("Stop all"), "stop");
  assert.equal(core.optOutWord("“Stop”"), "stop");
  assert.equal(core.optOutWord("stop 🛑"), "stop");
});

test("opt-out words inside a longer message are not an opt-out (whole message only)", () => {
  for (const m of ["Please stop by Saturday", "stop it", "weekend works", "I want to cancel my appointment", "don't stop", "end of the day", "", "   "]) {
    assert.equal(core.optOutWord(m), null, m);
  }
});

test("HELP and START", () => {
  assert.equal(core.isHelp("HELP"), true);
  assert.equal(core.isHelp("help?"), true);
  assert.equal(core.isHelp("Info"), true);
  assert.equal(core.isHelp("I need help with financing"), false);
  assert.equal(core.isStart("START"), true);
  assert.equal(core.isStart("unstop"), true);
  assert.equal(core.isStart("start the engine"), false);
});

// --- Phone numbers ---------------------------------------------------------------------------------

test("US numbers become E.164; anything else is refused", () => {
  assert.equal(core.toE164("(615) 555-0142"), "+16155550142");
  assert.equal(core.toE164("+1 615.555.0142"), "+16155550142");
  assert.equal(core.toE164("16155550142"), "+16155550142");
  assert.equal(core.toE164("555-0142"), null);
  assert.equal(core.toE164("+44 20 7946 0958"), null);
  assert.equal(core.toE164("(115) 555-0142"), null);
  assert.equal(core.toE164(""), null);
  assert.equal(core.displayPhone("+16155550142"), "(615) 555-0142");
});

// --- Quiet hours -------------------------------------------------------------------------------------

test("area code table: no code in two states, every state has zones", () => {
  const { count, listed } = codes.areaCodeTable();
  assert.equal(count, listed);
  assert.ok(count > 330);
  assert.equal(codes.stateOfAreaCode("615"), "TN");
  assert.equal(codes.stateOfAreaCode("305"), "FL");
  assert.equal(codes.stateOfAreaCode("405"), "OK");
  assert.equal(codes.stateOfAreaCode("000"), null);
  assert.equal(codes.stateCode("Tennessee"), "TN");
  assert.equal(codes.stateCode("fl"), "FL");
  assert.equal(codes.stateCode("Ontario"), null);
});

test("window is 8 a.m. to 8 p.m.: Florida and Oklahoma law, used for every state", () => {
  assert.equal(qh.WINDOW_START_HOUR, 8);
  assert.equal(qh.WINDOW_END_HOUR, 20);
  assert.equal(qh.legalEndHour("FL"), 20);
  assert.equal(qh.legalEndHour("OK"), 20);
  assert.equal(qh.legalEndHour("TX"), 21);
  assert.ok(qh.WINDOW_END_HOUR <= Math.min(...["FL", "OK", "TX", null].map(qh.legalEndHour)));
});

test("Florida: 7:59 p.m. Eastern is open, 8:00 p.m. is closed", () => {
  // 305 is Miami; Florida spans Eastern and Central, so both must be open.
  assert.equal(qh.quietHoursCheck(at("2026-07-15T23:59:00Z"), { phone: "+13055550100" }).ok, true);
  assert.equal(qh.quietHoursCheck(at("2026-07-16T00:00:00Z"), { phone: "+13055550100" }).ok, false);
  // Morning: 8:00 a.m. Eastern is still 7:00 a.m. in the panhandle, so the stricter answer waits.
  assert.equal(qh.quietHoursCheck(at("2026-07-15T12:00:00Z"), { phone: "+13055550100" }).ok, false);
  assert.equal(qh.quietHoursCheck(at("2026-07-15T13:00:00Z"), { phone: "+13055550100" }).ok, true);
});

test("Oklahoma: 7:59 p.m. Central is open, 8:00 p.m. is closed", () => {
  assert.equal(qh.quietHoursCheck(at("2026-07-16T00:59:00Z"), { phone: "+14055550100" }).ok, true);
  const closed = qh.quietHoursCheck(at("2026-07-16T01:00:00Z"), { phone: "+14055550100" });
  assert.equal(closed.ok, false);
  assert.match(closed.reason, /8 a\.m\. to 8 p\.m\./);
  assert.match(closed.reason, /405 \(OK\)/);
  assert.equal(qh.quietHoursCheck(at("2026-07-15T12:59:00Z"), { phone: "+14055550100" }).ok, false);
  assert.equal(qh.quietHoursCheck(at("2026-07-15T13:00:00Z"), { phone: "+14055550100" }).ok, true);
});

test("daylight saving: New York, spring forward (Mar 8 2026) and fall back (Nov 1 2026)", () => {
  const ny = { phone: "+12125550100" };
  // 12:30Z is 7:30 a.m. EST before the change, 8:30 a.m. EDT after.
  assert.equal(qh.quietHoursCheck(at("2026-03-07T12:30:00Z"), ny).ok, false);
  assert.equal(qh.quietHoursCheck(at("2026-03-09T12:30:00Z"), ny).ok, true);
  // And back: 8:30 a.m. EDT on Oct 31, 7:30 a.m. EST on Nov 2.
  assert.equal(qh.quietHoursCheck(at("2026-10-31T12:30:00Z"), ny).ok, true);
  assert.equal(qh.quietHoursCheck(at("2026-11-02T12:30:00Z"), ny).ok, false);
  // Evening: 23:30Z is 7:30 p.m. EDT in summer, 6:30 p.m. EST in winter; 00:30Z is 8:30 / 7:30.
  assert.equal(qh.quietHoursCheck(at("2026-07-16T00:30:00Z"), ny).ok, false);
  assert.equal(qh.quietHoursCheck(at("2026-12-16T00:30:00Z"), ny).ok, true);
});

test("Arizona keeps no daylight saving; the Navajo Nation's Mountain time is still checked", () => {
  const az = { phone: "+16025550100" };
  // July: Phoenix is UTC-7, Denver UTC-6. 14:30Z is 7:30 Phoenix: closed. 15:00Z is 8:00: open.
  assert.equal(qh.quietHoursCheck(at("2026-07-15T14:30:00Z"), az).ok, false);
  assert.equal(qh.quietHoursCheck(at("2026-07-15T15:00:00Z"), az).ok, true);
  // July evening: 02:30Z is 7:30 p.m. Phoenix but 8:30 p.m. Denver: the stricter one says no.
  assert.equal(qh.quietHoursCheck(at("2026-07-16T02:30:00Z"), az).ok, false);
});

test("a single-zone state and the lead's state widen the check (stricter)", () => {
  // A Georgia number at 8:30 a.m. Eastern is open...
  assert.equal(qh.quietHoursCheck(at("2026-07-15T12:30:00Z"), { phone: "+14045550100" }).ok, true);
  // ...but if the lead lives in Texas, it's 7:30 a.m. there: closed.
  const both = qh.quietHoursCheck(at("2026-07-15T12:30:00Z"), { phone: "+14045550100", state: "Texas" });
  assert.equal(both.ok, false);
  assert.match(both.reason, /state TX/);
});

test("unknown area code and no state: every US zone must be open (stricter window)", () => {
  const unknown = { phone: "+15555550100" };
  const z = qh.recipientZones(unknown);
  assert.deepEqual(z.basis, ["unknown"]);
  assert.ok(z.zones.includes("Pacific/Honolulu") && z.zones.includes("America/New_York"));
  // 10 a.m. Eastern (5 a.m. Hawaii): closed. 3 p.m. Eastern (10 a.m. Hawaii in winter): open.
  assert.equal(qh.quietHoursCheck(at("2026-12-15T15:00:00Z"), unknown).ok, false);
  assert.equal(qh.quietHoursCheck(at("2026-12-15T20:00:00Z"), unknown).ok, true);
  // There is an open stretch every day, so unknown numbers are slower, never blocked forever.
  const open = Array.from({ length: 96 }, (_, i) => qh.quietHoursCheck(new Date(Date.UTC(2026, 6, 15) + i * 15 * 60_000), unknown).ok);
  assert.ok(open.some(Boolean));
});

// --- The gate: consent, cap, halt, demo ------------------------------------------------------------

const facts = (over = {}) => ({
  kind: "automated",
  demo: false,
  envReady: true,
  enabled: true,
  hasFrom: true,
  halted: { halted: false },
  consent: true,
  quietHours: { ok: true },
  sentLast24h: 0,
  theyTextedLast24h: false,
  ...over,
});

test("gate: everything in order sends", () => {
  assert.deepEqual(core.smsGate(facts()), { ok: true });
});

test("gate: no consent, or revoked consent, never sends automated or manual", () => {
  for (const kind of ["automated", "manual"]) {
    const r = core.smsGate(facts({ kind, consent: false }));
    assert.equal(r.ok, false);
    assert.equal(r.code, "no_consent");
  }
});

test("gate: the 3-per-24h cap", () => {
  assert.equal(core.smsGate(facts({ sentLast24h: 2 })).ok, true);
  const capped = core.smsGate(facts({ sentLast24h: 3 }));
  assert.equal(capped.code, "cap");
  assert.match(capped.reason, /limit is 3/);
  assert.equal(core.smsGate(facts({ sentLast24h: 7 })).code, "cap");
  // Automated stays capped even mid-conversation.
  assert.equal(core.smsGate(facts({ sentLast24h: 3, theyTextedLast24h: true })).code, "cap");
  // A person answering someone who texted in the last day isn't held to it.
  assert.equal(core.smsGate(facts({ kind: "manual", sentLast24h: 3, theyTextedLast24h: true })).ok, true);
  assert.equal(core.smsGate(facts({ kind: "manual", sentLast24h: 3 })).code, "cap");
});

test("gate: quiet hours, halt, demo, env, switch, number", () => {
  assert.equal(core.smsGate(facts({ quietHours: { ok: false, reason: "late" } })).code, "quiet_hours");
  assert.equal(core.smsGate(facts({ halted: { halted: true, message: "halted" } })).code, "halted");
  assert.equal(core.smsGate(facts({ demo: true })).code, "demo");
  assert.equal(core.smsGate(facts({ envReady: false })).code, "env");
  assert.equal(core.smsGate(facts({ enabled: false })).code, "disabled");
  assert.equal(core.smsGate(facts({ hasFrom: false })).code, "no_from");
});

test("gate: the opt-out confirmation and HELP reply go without consent, at any hour, past the cap", () => {
  for (const kind of ["confirmation", "help"]) {
    assert.deepEqual(core.smsGate(facts({ kind, consent: false, quietHours: { ok: false, reason: "late" }, sentLast24h: 9 })), { ok: true });
    // ...but never from the demo, with texting off, or while Guardian has halted outbound.
    assert.equal(core.smsGate(facts({ kind, demo: true })).ok, false);
    assert.equal(core.smsGate(facts({ kind, enabled: false })).ok, false);
    assert.equal(core.smsGate(facts({ kind, halted: { halted: true, message: "halted" } })).ok, false);
  }
});

// --- What a text says ----------------------------------------------------------------------------

test("instant reply text: under 300 characters, names the dealer, says automated, STOP line, booking link", () => {
  const text = core.instantReplyText({ dealer: "Ridgeline Powersports", firstName: "Dana", unit: "new 2026 Example Trail 900", bookingLink: "https://crm.example.com/book/b1abc" });
  assert.ok(text.length <= core.AUTOMATED_MAX, `${text.length}`);
  assert.match(text, /^Ridgeline Powersports: Hi Dana,/);
  assert.match(text, /automated text from Ridgeline Powersports/);
  assert.match(text, /Reply STOP to opt out\.$/);
  assert.match(text, /https:\/\/crm\.example\.com\/book\/b1abc/);
  assert.deepEqual(core.checkText(text, { dealer: "Ridgeline Powersports", automated: true, first: true }), []);
  assert.doesNotMatch(text, /shortly|minutes|today|right away|hours/i);
});

test("instant reply text drops a long unit name to stay under 300, never the disclosure", () => {
  const link = `https://crm.example.com/book/b1${"x".repeat(43)}.${"y".repeat(22)}`;
  const text = core.instantReplyText({ dealer: "A Very Long Example Dealer Name Of Some Length", firstName: "Sam", unit: "2026 ".repeat(30), bookingLink: link });
  assert.ok(text.length <= core.AUTOMATED_MAX, `${text.length}`);
  assert.match(text, /automated/);
  assert.match(text, /STOP/);
  assert.ok(text.includes(link));
});

test("instant reply text without booking link or name", () => {
  const text = core.instantReplyText({ dealer: "Lakeside Marine", firstName: "", unit: "", bookingLink: null });
  assert.match(text, /^Lakeside Marine: Hi, thanks for your inquiry\./);
  assert.doesNotMatch(text, /Pick a time/);
});

test("checkText catches what's missing", () => {
  const d = { dealer: "Lakeside Marine", automated: true, first: true };
  assert.deepEqual(core.checkText("", d), ["The text is empty."]);
  const r = core.checkText("Hi there, thanks!", d);
  assert.ok(r.some((x) => /name Lakeside Marine/.test(x)));
  assert.ok(r.some((x) => /automated/.test(x)));
  assert.ok(r.some((x) => /STOP/.test(x)));
  assert.ok(core.checkText(`Lakeside Marine: ${"a".repeat(300)} automated STOP`, d).some((x) => /keep it to 300/.test(x)));
  // A later automated text still names the dealer, but needn't repeat the disclosure.
  assert.deepEqual(core.checkText("Lakeside Marine: see you Saturday.", { ...d, first: false }), []);
  assert.ok(core.checkText("x", { dealer: "", automated: false, first: false }).some((x) => /dealer name/.test(x)));
});

test("a person's first text gets the dealer name and STOP line added; later ones go as typed", () => {
  const first = core.prepareManualText("Hi Dana, the trailer is in.", "Lakeside Marine", true);
  assert.equal(first, "Lakeside Marine: Hi Dana, the trailer is in. Reply STOP to opt out.");
  assert.deepEqual(core.checkText(first, { dealer: "Lakeside Marine", automated: false, first: true }), []);
  assert.equal(core.prepareManualText(" Sounds good. ", "Lakeside Marine", false), "Sounds good.");
});

test("opt-out confirmation and HELP reply name the dealer and stay plain", () => {
  const c = core.optOutConfirmation("Lakeside Marine");
  assert.match(c, /^Lakeside Marine: /);
  assert.match(c, /unsubscribed/);
  assert.doesNotMatch(c, /offer|sale|deal|%|discount/i);
  const h = core.helpReply("Lakeside Marine", "sales@example.com or (615) 555-0100");
  assert.match(h, /^Lakeside Marine: /);
  assert.match(h, /sales@example\.com/);
  assert.match(h, /STOP/);
  assert.ok(h.length <= 300);
});

// --- Consent wording and source flags ------------------------------------------------------------

test("consent wording carries every required element and names the business", () => {
  const w = wording.smsConsentWording({ brand: "Lakeside Marine LLC", privacyUrl: "https://example.com/privacy", termsUrl: "https://example.com/sms-terms" });
  assert.deepEqual(wording.missingConsentElements(w, "Lakeside Marine LLC"), []);
  assert.match(w, /Consent is not required to buy anything/);
  assert.match(w, /Message and data rates may apply/);
  assert.match(w, /Privacy Policy: https:\/\/example\.com\/privacy/);
  assert.ok(wording.CONSENT_FORM_VERSION.length > 0);
});

test("consent wording that lacks elements is caught", () => {
  const missing = wording.missingConsentElements("Yes, text me.", "Lakeside Marine");
  for (const label of ["the business's name", '"automated"', "message frequency", '"Message and data rates may apply"', "STOP to opt out", "HELP for help"]) {
    assert.ok(missing.includes(label), label);
  }
  const otherBrand = wording.smsConsentWording({ brand: "Some Other Dealer" });
  assert.deepEqual(wording.missingConsentElements(otherBrand, "Lakeside Marine"), ["the business's name"]);
});

test("a lead source carries SMS consent only with an explicit opt-in field set to yes", () => {
  assert.deepEqual(source.sourceSmsOptIn('{"lead":{"phone":"6155550100","smsOptIn":true}}'), { field: "smsOptIn", value: "true" });
  assert.deepEqual(source.sourceSmsOptIn('{"sms_consent":"Yes"}'), { field: "sms_consent", value: "Yes" });
  assert.deepEqual(source.sourceSmsOptIn("<adf><prospect><customer><smsoptin>1</smsoptin></customer></prospect></adf>"), { field: "smsoptin", value: "1" });
  assert.deepEqual(source.sourceSmsOptIn('<contact><phone type="cellphone" textconsent="yes">6155550100</phone></contact>'), { field: "textconsent", value: "yes" });
  // No field, a "no", a preference for texts, or a general TCPA flag: no consent.
  for (const raw of [
    '<adf><prospect><customer><contact><phone type="cellphone" preferredcontact="1">6155550100</phone></contact></customer></prospect></adf>',
    '{"smsOptIn":false}',
    '{"smsOptIn":"no"}',
    '{"preferredContact":"text"}',
    '{"tcpaConsent":true}',
    '{"smsOptIn":true,"sms_consent":"no"}',
    "",
  ]) {
    assert.equal(source.sourceSmsOptIn(raw), null, raw);
  }
  assert.match(source.sourceConsentWording("Example Lead Network", { field: "smsOptIn", value: "true" }), /smsOptIn="true"/);
});

// --- Settings ---------------------------------------------------------------------------------------

test("texting settings: checked, and the switch says what's missing", () => {
  const ok = settings.validateSmsSettings({ fromNumber: "(615) 555-0100", subaccountSid: "", messagingServiceSid: "", privacyUrl: "https://example.com/privacy", termsUrl: "https://example.com/terms" });
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.fromNumber, "+16155550100");
  assert.deepEqual(settings.smsMissing(ok.settings, "Lakeside Marine"), []);
  assert.equal(settings.validateSmsSettings({ fromNumber: "12345" }).ok, false);
  assert.equal(settings.validateSmsSettings({ subaccountSid: "AC123" }).ok, false);
  assert.equal(settings.validateSmsSettings({ privacyUrl: "http://example.com" }).ok, false);
  const empty = settings.validateSmsSettings({});
  assert.equal(settings.smsMissing(empty.settings, "").length, 4);
});

// --- Twilio signatures ------------------------------------------------------------------------------

// The form example from https://www.twilio.com/docs/usage/webhooks/webhooks-security (the page
// doesn't print its auth token, so a fictional one is used and the official SDK is the reference).
const TOKEN = "12345abcdef12345abcdef12345abcde";
const URL_ = "https://example.com/myapp";
const PARAMS = { CallSid: "CA1234567890ABCDE", Caller: "+12349013030", Digits: "1234", From: "+12349013030", To: "+18005551212" };

test("signature matches Twilio's official SDK for the documented example", () => {
  const ours = sig.expectedTwilioSignature(TOKEN, URL_, PARAMS);
  assert.equal(ours, twilioWebhooks.getExpectedTwilioSignature(TOKEN, URL_, PARAMS));
  assert.equal(twilioWebhooks.validateRequest(TOKEN, ours, URL_, PARAMS), true);
  assert.equal(sig.validTwilioSignature(ours, [TOKEN], [URL_], PARAMS), true);
});

test("signature: the algorithm by hand (URL + sorted name/value pairs, HMAC-SHA1, base64)", async () => {
  const { createHmac } = await import("node:crypto");
  const data = URL_ + "CallSidCA1234567890ABCDECaller+12349013030Digits1234From+12349013030To+18005551212";
  assert.equal(sig.expectedTwilioSignature(TOKEN, URL_, PARAMS), createHmac("sha1", TOKEN).update(data).digest("base64"));
});

test("signature: tampering, wrong token, missing header all fail", () => {
  const good = sig.expectedTwilioSignature(TOKEN, URL_, PARAMS);
  assert.equal(sig.validTwilioSignature(good, [TOKEN], [URL_], { ...PARAMS, Digits: "9999" }), false);
  assert.equal(sig.validTwilioSignature(good, ["wrong-token"], [URL_], PARAMS), false);
  assert.equal(sig.validTwilioSignature(good, [TOKEN], ["https://example.com/other"], PARAMS), false);
  assert.equal(sig.validTwilioSignature(null, [TOKEN], [URL_], PARAMS), false);
  assert.equal(sig.validTwilioSignature("", [TOKEN], [URL_], PARAMS), false);
  assert.equal(sig.validTwilioSignature(good, [""], [URL_], PARAMS), false);
});

test("signature: a subaccount's token is accepted when it is one of the tokens", () => {
  const sub = "fedcba54321fedcba54321fedcba5432";
  const signed = sig.expectedTwilioSignature(sub, URL_, PARAMS);
  assert.equal(sig.validTwilioSignature(signed, [TOKEN], [URL_], PARAMS), false);
  assert.equal(sig.validTwilioSignature(signed, [TOKEN, sub], [URL_], PARAMS), true);
});

test("signature: Twilio may sign with or without the default port, as the SDK allows", () => {
  const withPort = sig.expectedTwilioSignature(TOKEN, "https://example.com:443/api/sms/inbound?x=1", PARAMS);
  assert.equal(sig.validTwilioSignature(withPort, [TOKEN], ["https://example.com/api/sms/inbound?x=1"], PARAMS), true);
  assert.equal(twilioWebhooks.validateRequest(TOKEN, withPort, "https://example.com/api/sms/inbound?x=1", PARAMS), true);
  const without = sig.expectedTwilioSignature(TOKEN, "https://example.com/api/sms/inbound", PARAMS);
  assert.equal(sig.validTwilioSignature(without, [TOKEN], ["https://example.com:443/api/sms/inbound"], PARAMS), true);
});

test("signature: an inbound SMS body, parsed from the form, with repeated fields, matches the SDK", () => {
  const body = "ToCountry=US&Body=Stop.&MessageSid=SM" + "a".repeat(32) + "&From=%2B16155550142&To=%2B16155550100&MediaUrl0=x&MediaUrl0=a";
  const params = sig.formParams(body);
  assert.deepEqual(params.MediaUrl0, ["x", "a"]);
  assert.equal(sig.field(params, "From"), "+16155550142");
  assert.equal(sig.field(params, "MediaUrl0"), "x");
  const url = "https://crm.example.com/api/sms/inbound";
  const reference = twilioWebhooks.getExpectedTwilioSignature(TOKEN, url, params);
  assert.equal(sig.expectedTwilioSignature(TOKEN, url, params), reference);
  assert.equal(sig.validTwilioSignature(reference, [TOKEN], [url], params), true);
  assert.equal(core.optOutWord(sig.field(params, "Body")), "stop");
});
