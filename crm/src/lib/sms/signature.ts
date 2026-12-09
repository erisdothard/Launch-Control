import { createHmac, timingSafeEqual } from "node:crypto";

// Checks Twilio's X-Twilio-Signature on a webhook (https://www.twilio.com/docs/usage/webhooks/webhooks-security).
// The algorithm is the one Twilio's own Node SDK uses (twilio/lib/webhooks/webhooks.js
// getExpectedTwilioSignature, validateRequest): the full URL Twilio called, then every POST parameter
// sorted by name with its name and value appended (a repeated name: each distinct value, sorted),
// HMAC-SHA1 keyed with the account's auth token, base64. The SDK also tries the URL with and without
// the default port, since Twilio may have signed either; so does this. The tests check it against the
// SDK itself.

export type WebhookParams = Readonly<Record<string, string | readonly string[]>>;

function paramString(name: string, value: string | readonly string[]): string {
  if (typeof value === "string") return name + value;
  return [...new Set(value)]
    .sort()
    .map((v) => name + v)
    .join("");
}

/** The signature Twilio sends for this URL and these parameters. */
export function expectedTwilioSignature(authToken: string, url: string, params: WebhookParams): string {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + paramString(key, params[key]), url);
  return createHmac("sha1", authToken).update(Buffer.from(data, "utf-8")).digest("base64");
}

/** The URL as given, with the default port added, and without any port. */
export function urlVariants(url: string): string[] {
  const m = /^(https?:\/\/)([^/?#]*)(.*)$/i.exec(url);
  if (!m) return [url];
  const [, scheme, authority, rest] = m;
  const colon = authority.lastIndexOf(":");
  const host = colon > authority.lastIndexOf("]") && colon !== -1 ? authority.slice(0, colon) : authority;
  const port = scheme.toLowerCase() === "https://" ? ":443" : ":80";
  return [...new Set([url, scheme + host + port + rest, scheme + host + rest])];
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * True when the signature matches one of the tokens for one of the URLs. Several URLs: the address
 * the request arrived on and the public address Twilio was given (a proxy can change one of them).
 * Several tokens: the main account's and the dealer subaccount's (a webhook is signed by the account
 * that owns the number).
 */
export function validTwilioSignature(signature: string | null, tokens: readonly string[], urls: readonly string[], params: WebhookParams): boolean {
  if (!signature) return false;
  for (const token of tokens) {
    if (!token) continue;
    for (const url of urls.flatMap(urlVariants)) if (same(signature, expectedTwilioSignature(token, url, params))) return true;
  }
  return false;
}

/** Form fields of a webhook body; a name that appears twice keeps every value. */
export function formParams(body: string): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of new URLSearchParams(body)) {
    const prev = out[key];
    out[key] = prev === undefined ? value : Array.isArray(prev) ? [...prev, value] : [prev, value];
  }
  return out;
}

/** One field as a string (the first, when repeated). */
export function field(params: WebhookParams, name: string): string {
  const v = params[name];
  return typeof v === "string" ? v : (v?.[0] ?? "");
}
