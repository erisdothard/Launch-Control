import "server-only";
import type { NextRequest } from "next/server";
import { field, formParams, validTwilioSignature, type WebhookParams } from "./signature";
import { subaccountsInUse } from "./send";
import { subaccountAuthToken, twilioEnv, type TwilioEnv } from "./twilio";

// Shared by the two Twilio webhooks (app/api/sms/inbound, app/api/sms/status): reads the form body and
// checks X-Twilio-Signature before anything else is looked at. A request that fails is refused with a
// 403 and touches nothing.

export const MAX_WEBHOOK_BYTES = 64_000;
export const EMPTY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response></Response>';

export type Verified = { ok: true; env: TwilioEnv; params: WebhookParams } | { ok: false; status: number; error: string };

export async function verifyTwilioWebhook(request: NextRequest, db: unknown): Promise<Verified> {
  const env = twilioEnv();
  if (!env.ok) return { ok: false, status: 503, error: "texting not configured" };
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_WEBHOOK_BYTES) return { ok: false, status: 413, error: "too large" };
  const raw = await request.text();
  if (raw.length > MAX_WEBHOOK_BYTES) return { ok: false, status: 413, error: "too large" };
  const params = formParams(raw);

  // Twilio signs with the auth token of the account that owns the number: the main one, or the
  // dealer's subaccount (whose token the main keys can read). Only subaccounts this CRM uses count.
  const tokens = [env.env.authToken];
  const accountSid = field(params, "AccountSid");
  if (accountSid && accountSid !== env.env.accountSid && (await subaccountsInUse(db)).includes(accountSid)) {
    const sub = await subaccountAuthToken(env.env, accountSid);
    if (sub) tokens.push(sub);
  }
  // The address Twilio was given (CRM_PUBLIC_URL) and the one the request arrived on.
  const url = new URL(request.url);
  const urls = [`${env.env.baseUrl}${url.pathname}${url.search}`, request.url];
  if (!validTwilioSignature(request.headers.get("x-twilio-signature"), tokens, urls, params)) {
    return { ok: false, status: 403, error: "bad signature" };
  }
  return { ok: true, env: env.env, params };
}
