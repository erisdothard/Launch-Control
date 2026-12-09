// The booking link's token: /book/<token>. It names one lead and the intake point whose booking
// settings apply, and is HMAC-signed, so it can't be guessed or edited to reach someone else's
// lead. Whoever holds the link can book, change or cancel that lead's visit, which is the point:
// it goes only to the lead's own email. Pure; the secret is passed in, so tests need no env.
//
// Shape: "b1" + base64url(16-byte lead id + 16-byte intake point id) + "." + base64url(first 16
// bytes of HMAC-SHA256). 68 characters, URL-safe.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export interface BookingTarget {
  leadId: string;
  endpointId: string;
}

const VERSION = "b1";
const MAC_BYTES = 16;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** What a token can look like; anything else is refused before any crypto. */
export const BOOKING_TOKEN = /^b1[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{22}$/;

const uuidBytes = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex");
function uuidFrom(bytes: Buffer): string {
  const h = bytes.toString("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function mac(payload: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(`booking:${payload}`).digest().subarray(0, MAC_BYTES);
}

export function signBookingToken(target: BookingTarget, secret: string): string {
  if (!secret) throw new Error("No booking secret configured");
  if (!UUID.test(target.leadId) || !UUID.test(target.endpointId)) throw new Error("Booking token needs a lead id and an intake point id");
  const payload = VERSION + Buffer.concat([uuidBytes(target.leadId), uuidBytes(target.endpointId)]).toString("base64url");
  return `${payload}.${mac(payload, secret).toString("base64url")}`;
}

/** The lead and intake point a token names, or null when it is malformed or the signature is wrong. */
export function readBookingToken(token: unknown, secret: string): BookingTarget | null {
  if (!secret || typeof token !== "string" || !BOOKING_TOKEN.test(token)) return null;
  const [payload, given] = token.split(".");
  const expected = mac(payload, secret);
  const got = Buffer.from(given, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  const bytes = Buffer.from(payload.slice(VERSION.length), "base64url");
  if (bytes.length !== 32) return null;
  return { leadId: uuidFrom(bytes.subarray(0, 16)), endpointId: uuidFrom(bytes.subarray(16)) };
}

/** What the rate limit counts by: a hash, so the table never holds a working link. */
export function bookingTokenKey(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
