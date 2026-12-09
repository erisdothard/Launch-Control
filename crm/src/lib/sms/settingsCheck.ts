import { toE164 } from "./core";

// Checks for an intake point's Texting settings (pure; used by Settings' actions and by the tests).

export interface SmsSettingsInput {
  subaccountSid: string;
  fromNumber: string;
  messagingServiceSid: string;
  privacyUrl: string;
  termsUrl: string;
}

const ACCOUNT_SID = /^AC[0-9a-f]{32}$/;
const SERVICE_SID = /^MG[0-9a-f]{32}$/;
const URL_MAX = 500;

function httpsUrl(value: string): string | null {
  if (!value) return "";
  if (value.length > URL_MAX) return null;
  try {
    const u = new URL(value);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

/** The settings cleaned for saving, or what's wrong with them. Empty fields are allowed (saved as none). */
export function validateSmsSettings(input: unknown): { ok: true; settings: SmsSettingsInput } | { ok: false; error: string } {
  if (!input || typeof input !== "object") return { ok: false, error: "Nothing to save." };
  const v = input as Record<string, unknown>;
  const s = (k: string) => (typeof v[k] === "string" ? (v[k] as string).trim() : "");
  const subaccountSid = s("subaccountSid");
  const messagingServiceSid = s("messagingServiceSid");
  const fromTyped = s("fromNumber");
  const fromNumber = fromTyped ? toE164(fromTyped) : "";
  const privacyUrl = httpsUrl(s("privacyUrl"));
  const termsUrl = httpsUrl(s("termsUrl"));
  if (subaccountSid && !ACCOUNT_SID.test(subaccountSid)) return { ok: false, error: "The subaccount SID starts with AC and has 32 more letters and digits (Twilio Console > Subaccounts)." };
  if (messagingServiceSid && !SERVICE_SID.test(messagingServiceSid)) return { ok: false, error: "The Messaging Service SID starts with MG and has 32 more letters and digits." };
  if (fromNumber === null) return { ok: false, error: "The texting number has to be a US number, like (615) 555-0100." };
  if (privacyUrl === null) return { ok: false, error: "The privacy policy link has to be a full https:// address." };
  if (termsUrl === null) return { ok: false, error: "The SMS terms link has to be a full https:// address." };
  return { ok: true, settings: { subaccountSid, fromNumber, messagingServiceSid, privacyUrl, termsUrl } };
}

/**
 * What's missing before Texting can go on, in plain words; empty when nothing is. The server's
 * Twilio keys are checked separately (they are env, not settings).
 */
export function smsMissing(s: SmsSettingsInput, dealerName: string): string[] {
  return [
    !dealerName.trim() && "the dealer name (under Instant reply)",
    !s.fromNumber && "the dealer's registered texting number",
    !s.privacyUrl && "a link to the dealer's privacy policy",
    !s.termsUrl && "a link to the dealer's SMS terms",
  ].filter((m): m is string => Boolean(m));
}
