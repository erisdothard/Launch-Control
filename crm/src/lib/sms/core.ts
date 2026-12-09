// Texting rules as pure functions (dealer product, step 4): phone numbers, opt-out and HELP words,
// the wording every automated text must carry, the instant-reply text, and the gate every send passes.
// lib/sms/send.ts gathers the facts and asks the gate; nothing here does I/O.
// Research behind each rule: harness/research/texting-build.md (outside this public repo).

// --- Phone numbers -----------------------------------------------------------------------------------

/** A US number as E.164 ("+16155550142"), or null: texts only go to US numbers. */
export function toE164(value: string | null | undefined): string | null {
  const digits = (value ?? "").replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  // NANP: area code and exchange can't start with 0 or 1.
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(national) ? `+1${national}` : null;
}

/** "+16155550142" -> "(615) 555-0142" for the screen. */
export function displayPhone(e164: string): string {
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return m ? `(${m[1]}) ${m[2]}-${m[3]}` : e164;
}

// --- Words a person texts back ---------------------------------------------------------------------

/**
 * The seven opt-out words of the FCC order effective 2026-11-25 (FCC 26-67), plus the spellings of
 * "opt out" and Twilio's STOPALL. Matched against the WHOLE message, case and punctuation aside:
 * "Stop." and "OPT-OUT" count, "don't stop texting me" doesn't.
 */
export const OPT_OUT_WORDS: readonly string[] = ["stop", "quit", "end", "revoke", "opt out", "cancel", "unsubscribe"];
const OPT_OUT_SPELLINGS: Readonly<Record<string, string>> = {
  optout: "opt out",
  "opt-out": "opt out",
  "opt out": "opt out",
  stopall: "stop",
  "stop all": "stop",
};

const HELP_WORDS: readonly string[] = ["help", "info"];

/** The message as one comparable phrase: lower case, outer punctuation and extra spaces gone. */
export function keywordOf(body: string): string {
  return body
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, "")
    .replace(/\s+/g, " ");
}

/** The opt-out word this message is, or null. */
export function optOutWord(body: string): string | null {
  const k = keywordOf(body);
  if (OPT_OUT_WORDS.includes(k)) return k;
  return OPT_OUT_SPELLINGS[k] ?? null;
}

/** Whether the whole message asks for help. */
export function isHelp(body: string): boolean {
  return HELP_WORDS.includes(keywordOf(body));
}

/** Whether the whole message asks to be texted again after opting out (Twilio's START/UNSTOP). */
export function isStart(body: string): boolean {
  return ["start", "unstop"].includes(keywordOf(body));
}

// --- What a text must say --------------------------------------------------------------------------

/** One text segment at the most for the automated first reply; the brief allows up to 300 characters. */
export const AUTOMATED_MAX = 300;
/** A person's manual text: Twilio splits longer bodies into segments; 1,600 is its cap. */
export const MANUAL_MAX = 1600;
export const STOP_LINE = "Reply STOP to opt out.";

export const automatedLine = (dealer: string): string => `This is an automated text from ${dealer}.`;

/** The reply to an opt-out word: confirms, says nothing else (no win-back), and is the last text. */
export function optOutConfirmation(dealer: string): string {
  return `${dealer}: You're unsubscribed and won't get more texts from us. Reply START to resubscribe.`;
}

/** The reply to HELP: who this is and how to reach a person. */
export function helpReply(dealer: string, contact: string): string {
  const reach = contact.trim() ? ` Reach us at ${contact.trim()}.` : "";
  return `${dealer}: Texts about your inquiry.${reach} Msg & data rates may apply. ${STOP_LINE}`;
}

export interface InstantTextInput {
  dealer: string;
  firstName: string;
  /** The unit they asked about, "" when none. */
  unit: string;
  /** The lead's own booking page, or null when Booking link is off. */
  bookingLink: string | null;
}

/**
 * The text twin of the instant first reply. A fixed template, not AI-written: it answers the inquiry
 * (CTIA "informational"), names the dealer, says it is automated, carries the booking link when there
 * is one, and the STOP line. It makes no promise about when a person will answer.
 */
export function instantReplyText(input: InstantTextInput): string {
  const dealer = input.dealer.trim();
  const hi = input.firstName.trim() ? `Hi ${input.firstName.trim()}, ` : "Hi, ";
  const link = input.bookingLink ? `Pick a time to come by: ${input.bookingLink}` : "";
  const tail = [automatedLine(dealer), link, STOP_LINE].filter(Boolean).join(" ");
  const opening = (unit: string) => `${dealer}: ${hi}thanks for your inquiry${unit ? ` about the ${unit}` : ""}. We got it and will be in touch.`;
  // Shorter and shorter until it fits; the dealer's name, "automated" and STOP are in every one.
  const candidates = [
    `${opening(input.unit.trim())} ${tail}`,
    `${opening("")} ${tail}`,
    `${dealer}: Thanks for your inquiry. ${tail}`,
    [`${dealer}: Thanks for your inquiry. Automated text.`, input.bookingLink ? `Book: ${input.bookingLink}` : "", STOP_LINE].filter(Boolean).join(" "),
  ];
  return candidates.find((t) => t.length <= AUTOMATED_MAX) ?? candidates[candidates.length - 1];
}

export interface TextCheckInput {
  dealer: string;
  automated: boolean;
  /** The first text this dealer sends this number. */
  first: boolean;
}

/** Reasons a text can't go as written; empty when it can. */
export function checkText(body: string, c: TextCheckInput): string[] {
  const reasons: string[] = [];
  const text = body.trim();
  const dealer = c.dealer.trim();
  if (!text) return ["The text is empty."];
  const max = c.automated ? AUTOMATED_MAX : MANUAL_MAX;
  if (text.length > max) reasons.push(`It's ${text.length} characters; keep it to ${max}.`);
  if (!dealer) reasons.push("No dealer name is set, and every text has to say who it's from.");
  else if (c.automated || c.first) {
    if (!text.toLowerCase().includes(dealer.toLowerCase())) reasons.push(`It has to name ${dealer}.`);
  }
  if (c.automated && c.first && !/\bautomated\b/i.test(text)) reasons.push("The first automated text has to say it's automated.");
  if (c.first && !/\bstop\b/i.test(text)) reasons.push('The first text has to say "Reply STOP to opt out".');
  return reasons;
}

/** A person's manual text, with the dealer's name in front when it's the first text to this number. */
export function prepareManualText(body: string, dealer: string, first: boolean): string {
  const text = body.trim();
  if (!first) return text;
  const named = text.toLowerCase().includes(dealer.toLowerCase()) ? text : `${dealer}: ${text}`;
  return /\bstop\b/i.test(named) ? named : `${named} ${STOP_LINE}`;
}

// --- The gate ----------------------------------------------------------------------------------------

/** Automated texts one number may get in 24 hours (also Florida's and Oklahoma's limit). */
export const DAILY_CAP = 3;

/**
 * automated     instant reply and anything else a machine starts
 * manual        a person on the lead page
 * confirmation  the one reply to an opt-out word
 * help          the reply to HELP
 */
export type SendKind = "automated" | "manual" | "confirmation" | "help";

export interface GateFacts {
  kind: SendKind;
  demo: boolean;
  /** Twilio keys and the public URL are set on the server. */
  envReady: boolean;
  /** The intake point's Texting switch. */
  enabled: boolean;
  /** The intake point has a from number. */
  hasFrom: boolean;
  halted: { halted: false } | { halted: true; message: string };
  /** A live (unrevoked) consent for this number and dealer. */
  consent: boolean;
  quietHours: { ok: true } | { ok: false; reason: string };
  /** Automated and manual texts this number got in the last 24 hours (confirmations and HELP replies not counted). */
  sentLast24h: number;
  /** The person texted this dealer in the last 24 hours (a live conversation). */
  theyTextedLast24h: boolean;
}

export type GateCode = "demo" | "env" | "disabled" | "no_from" | "halted" | "no_consent" | "quiet_hours" | "cap";
export type GateResult = { ok: true } | { ok: false; code: GateCode; reason: string };

const refuse = (code: GateCode, reason: string): GateResult => ({ ok: false, code, reason });

/**
 * Whether a text may go. Every kind needs: not the demo, the server set up, the switch on, a from
 * number, Guardian's halt clear. Then:
 *   automated  consent on file, inside 8 a.m.-8 p.m. there, and under 3 in 24 hours
 *   manual     consent on file and inside the window; the cap too, unless they texted in the last
 *              24 hours (a person answering a person isn't a solicitation)
 *   confirmation, help  none of those: they answer a text the person just sent, and an opt-out
 *              confirmation must go to someone whose consent was just revoked
 */
export function smsGate(f: GateFacts): GateResult {
  if (f.demo) return refuse("demo", "The demo never sends texts.");
  if (!f.envReady) return refuse("env", "Texting isn't set up on the server (Twilio keys).");
  if (!f.enabled) return refuse("disabled", "Texting is off for this dealer.");
  if (!f.hasFrom) return refuse("no_from", "This dealer has no texting number.");
  if (f.halted.halted) return refuse("halted", f.halted.message);
  if (f.kind === "confirmation" || f.kind === "help") return { ok: true };
  if (!f.consent) return refuse("no_consent", "No text consent on file for this number, or they opted out.");
  if (!f.quietHours.ok) return refuse("quiet_hours", f.quietHours.reason);
  const capped = f.sentLast24h >= DAILY_CAP && (f.kind === "automated" || !f.theyTextedLast24h);
  if (capped) return refuse("cap", `This number already got ${f.sentLast24h} texts in the last 24 hours; the limit is ${DAILY_CAP}.`);
  return { ok: true };
}
