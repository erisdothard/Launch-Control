// Whether a lead source said the person agreed to texts (pure).
// ADF and Boats Group LeadFlow have no standard SMS consent field, so a lead carries consent ONLY when
// its payload has a field explicitly named for SMS/text opt-in or consent with a clear yes. A phone
// number, a "preferred contact: text" or a general TCPA flag is not SMS consent. Anything unclear: no.

const FIELD = String.raw`(?:sms|text|texting|txt)[_\- ]?(?:opt[_\- ]?in|consent|permission|optin)`;
const YES = /^(?:true|yes|y|1|on|opted[_\- ]?in|granted|consented)$/i;

// JSON: "smsOptIn": true / "sms_consent": "yes"
const JSON_FIELD = new RegExp(`"(${FIELD}(?:ed)?)"\\s*:\\s*("?)([A-Za-z0-9_\\- ]{1,20})\\2`, "gi");
// XML element: <smsoptin>yes</smsoptin>, <sms_consent>true</sms_consent>
const XML_ELEMENT = new RegExp(`<(${FIELD}(?:ed)?)\\b[^>]*>\\s*([^<]{1,20}?)\\s*</\\1\\s*>`, "gi");
// XML attribute: <phone smsoptin="1">
const XML_ATTR = new RegExp(`\\b(${FIELD}(?:ed)?)\\s*=\\s*["']([^"']{1,20})["']`, "gi");

export interface SourceOptIn {
  field: string;
  value: string;
}

/** The explicit SMS opt-in a payload carries, or null. A "no" anywhere beats a "yes". */
export function sourceSmsOptIn(raw: string): SourceOptIn | null {
  const found: SourceOptIn[] = [];
  for (const re of [JSON_FIELD, XML_ELEMENT, XML_ATTR]) {
    for (const m of raw.matchAll(re)) {
      const value = (re === JSON_FIELD ? m[3] : m[2]).trim();
      found.push({ field: m[1], value });
    }
  }
  if (found.length === 0 || found.some((f) => !YES.test(f.value))) return null;
  return found[0];
}

/** What is stored as the consent wording for a source's flag: the source didn't send its own text. */
export function sourceConsentWording(provider: string, opt: SourceOptIn): string {
  const who = provider.trim() || "The lead source";
  return `${who} sent the field ${opt.field}="${opt.value}" with this lead. The wording the person saw was not sent with it.`;
}
