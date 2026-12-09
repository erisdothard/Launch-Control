// The SMS consent wording shown beside an unchecked, optional checkbox (pure; used by the server to
// record exactly what was shown, and by components/sms/SmsConsentField.tsx to show it).
// Draft from harness/research/texting-build.md section 2.4, built from the CTIA call-to-action list,
// Twilio error 30909 and 47 CFR 64.1200(f)(9). Have a TCPA lawyer read it before a dealer goes live.
// Bump CONSENT_FORM_VERSION whenever the wording changes: each consent row keeps the version it saw.

export const CONSENT_FORM_VERSION = "sms-consent-2026-12-08";

export interface ConsentWordingInput {
  /** The business the texts come from: the dealer's legal name, or this company's for its own forms. */
  brand: string;
  privacyUrl?: string | null;
  termsUrl?: string | null;
}

/** The sentence beside the checkbox, as plain text (also what is stored with the consent). */
export function smsConsentWording(input: ConsentWordingInput): string {
  const brand = input.brand.replace(/\s+/g, " ").trim();
  const links = [input.privacyUrl && `Privacy Policy: ${input.privacyUrl}`, input.termsUrl && `SMS Terms: ${input.termsUrl}`].filter(Boolean).join(" · ");
  return (
    `Yes, text me at the number above about my inquiry and offers from ${brand}, including automated texts. ` +
    "Consent is not required to buy anything. Message frequency varies. Message and data rates may apply. " +
    "Reply STOP to opt out, HELP for help." +
    (links ? ` ${links}` : "")
  );
}

/** What carriers and the research require the wording to carry; each must be in it. */
const REQUIRED: ReadonlyArray<{ label: string; test: (t: string, brand: string) => boolean }> = [
  { label: "the business's name", test: (t, brand) => brand.length > 0 && t.toLowerCase().includes(brand.toLowerCase()) },
  { label: '"automated"', test: (t) => /\bautomated\b/i.test(t) },
  { label: "that consent isn't a condition of purchase", test: (t) => /not (required|a condition)/i.test(t) },
  { label: "message frequency", test: (t) => /message frequency/i.test(t) },
  { label: '"Message and data rates may apply"', test: (t) => /(message|msg) (and|&) data rates may apply/i.test(t) },
  { label: "STOP to opt out", test: (t) => /\bSTOP\b/.test(t) },
  { label: "HELP for help", test: (t) => /\bHELP\b/.test(t) },
];

/** What the given wording is missing; empty when it carries everything. */
export function missingConsentElements(wording: string, brand: string): string[] {
  const t = wording.replace(/\s+/g, " ").trim();
  return REQUIRED.filter((r) => !r.test(t, brand.trim())).map((r) => r.label);
}
