// Where a website inquiry came from: the campaign tags on the page the visitor booked from, as the
// marketing site passes them to /api/inquiry (leads.acquisition, migration 20261205000002). Pure.
//
// Everything here arrives from a public form, so nothing is trusted: only the five known keys are
// kept, each must be a string, control characters are dropped and every value is cut to a cap.

export const ACQUISITION_CAPS = {
  utm_source: 100,
  utm_medium: 100,
  utm_campaign: 150,
  ref: 64,
  landing_page: 300,
} as const;

export type AcquisitionKey = keyof typeof ACQUISITION_CAPS;
export type Acquisition = Partial<Record<AcquisitionKey, string>>;

const KEYS = Object.keys(ACQUISITION_CAPS) as AcquisitionKey[];
// C0 controls, DEL and the C1 block.
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;

function clean(key: AcquisitionKey, raw: unknown): string {
  if (typeof raw !== "string") return "";
  const value = raw.replace(CONTROL, "").trim().slice(0, ACQUISITION_CAPS[key]);
  // A referral code is a short token; anything else in it is not one.
  if (key === "ref") return /^[A-Za-z0-9_.-]+$/.test(value) ? value : "";
  // A path on our own site, never a full address and never its query string.
  if (key === "landing_page") return value.startsWith("/") && !value.startsWith("//") ? value.split(/[?#]/)[0] : "";
  return value;
}

/** The tags worth keeping from whatever the site sent, or null when there are none. */
export function readAcquisition(input: unknown): Acquisition | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const source = input as Record<string, unknown>;
  const out: Acquisition = {};
  for (const key of KEYS) {
    const value = clean(key, source[key]);
    if (value) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}
