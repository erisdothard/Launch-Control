import "server-only";
import { isDemoMode } from "@/lib/demo/mode";
import { bookingBaseUrl } from "@/lib/booking/server";

// Twilio over plain REST (Programmable Messaging, API 2010-04-01), so the CRM carries no SDK.
//   Send     POST https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/Messages.json
//            form fields To, From or MessagingServiceSid, Body, StatusCallback
//            (https://www.twilio.com/docs/messaging/api/message-resource)
//   Account  GET  https://api.twilio.com/2010-04-01/Accounts/{SubaccountSid}.json -> auth_token
//            (https://www.twilio.com/docs/iam/api/subaccounts: the parent's keys reach a
//            subaccount's 2010 resources, and fetching it returns its auth token)
// Keys live only in env: TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN for the main (ISV) account. A
// dealer's subaccount SID is on its intake point; its token is read from the API when a webhook from
// one of its numbers has to be checked, and kept in memory only.

const API = "https://api.twilio.com/2010-04-01";
const TIMEOUT_MS = 15_000;
const SID = /^AC[0-9a-f]{32}$/;

export interface TwilioEnv {
  accountSid: string;
  authToken: string;
  /** Where Twilio calls back: the CRM's public address. */
  baseUrl: string;
}

/** The server's Twilio setup, or null with what's missing. */
export function twilioEnv(): { ok: true; env: TwilioEnv } | { ok: false; missing: string[] } {
  const accountSid = process.env.TWILIO_ACCOUNT_SID?.trim() ?? "";
  const authToken = process.env.TWILIO_AUTH_TOKEN?.trim() ?? "";
  const baseUrl = bookingBaseUrl();
  const missing = [
    !SID.test(accountSid) && "TWILIO_ACCOUNT_SID",
    !authToken && "TWILIO_AUTH_TOKEN",
    !baseUrl && "CRM_PUBLIC_URL",
  ].filter((m): m is string => Boolean(m));
  if (missing.length || !baseUrl) return { ok: false, missing };
  return { ok: true, env: { accountSid, authToken, baseUrl } };
}

/** Why this deployment can't text, in words for Settings; null when it can. */
export function smsServerNotReady(): string | null {
  if (isDemoMode()) return "The demo never sends texts.";
  const env = twilioEnv();
  if (!env.ok) return `Texting needs ${env.missing.join(", ")} set on the server.`;
  return null;
}

function basicAuth(env: TwilioEnv): string {
  return `Basic ${Buffer.from(`${env.accountSid}:${env.authToken}`).toString("base64")}`;
}

export interface TwilioSend {
  /** The account the message belongs to: the dealer's subaccount, or the main account. */
  accountSid: string;
  to: string;
  from: string;
  messagingServiceSid: string | null;
  body: string;
}

export type TwilioSendResult =
  | { ok: true; sid: string; status: string }
  | { ok: false; code: number | null; error: string };

/** Sends one text. Never throws. */
export async function twilioSendMessage(env: TwilioEnv, msg: TwilioSend): Promise<TwilioSendResult> {
  const form = new URLSearchParams({ To: msg.to, Body: msg.body, StatusCallback: `${env.baseUrl}/api/sms/status` });
  // A Messaging Service carries the dealer's A2P campaign; without one, the registered number itself.
  if (msg.messagingServiceSid) form.set("MessagingServiceSid", msg.messagingServiceSid);
  else form.set("From", msg.from);
  try {
    const res = await fetch(`${API}/Accounts/${msg.accountSid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: basicAuth(env), "Content-Type": "application/x-www-form-urlencoded" },
      body: form,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const json = (await res.json().catch(() => ({}))) as { sid?: string; status?: string; code?: number; message?: string; error_code?: number | null; error_message?: string | null };
    if (!res.ok || !json.sid) return { ok: false, code: json.code ?? null, error: json.message ?? `Twilio answered ${res.status}.` };
    return { ok: true, sid: json.sid, status: json.status ?? "queued" };
  } catch (err) {
    return { ok: false, code: null, error: err instanceof Error ? err.message : String(err) };
  }
}

const subaccountTokens = new Map<string, { token: string; at: number }>();
const TOKEN_TTL_MS = 10 * 60 * 1000;

/** A dealer subaccount's auth token (to check webhooks its numbers send), or null. Never throws. */
export async function subaccountAuthToken(env: TwilioEnv, subaccountSid: string): Promise<string | null> {
  if (!SID.test(subaccountSid)) return null;
  const cached = subaccountTokens.get(subaccountSid);
  if (cached && Date.now() - cached.at < TOKEN_TTL_MS) return cached.token;
  try {
    const res = await fetch(`${API}/Accounts/${subaccountSid}.json`, {
      headers: { Authorization: basicAuth(env) },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { auth_token?: string };
    if (!json.auth_token) return null;
    subaccountTokens.set(subaccountSid, { token: json.auth_token, at: Date.now() });
    return json.auth_token;
  } catch {
    return null;
  }
}

/** Twilio error 21610: the number replied STOP to this sender, so Twilio blocks the send itself. */
export const TWILIO_UNSUBSCRIBED = 21610;
