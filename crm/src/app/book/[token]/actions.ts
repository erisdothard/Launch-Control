"use server";

import { headers } from "next/headers";
import { BOOKING_COPY } from "@/lib/booking/copy";
import { bookVisit, cancelVisit, type BookingResult } from "@/lib/booking/server";
import { recordBookingConsent } from "@/lib/sms/bookingConsent";

// The booking page's two actions. No login: the signed token from the URL is the credential, and
// lib/booking/server.ts checks it, rate-limits by it and validates every field again on each call.

export interface BookVisitInput {
  start: string;
  visitType: string;
  name: string;
  phone: string;
  /** The optional SMS box was ticked (it shows only when the dealer's texting is on). */
  smsConsent?: boolean;
}

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");

export async function bookVisitAction(token: string, input: BookVisitInput): Promise<BookingResult> {
  if (typeof token !== "string" || !input || typeof input !== "object") return { ok: false, error: BOOKING_COPY.errors.invalid };
  const phone = str(input.phone, 80);
  const result = await bookVisit(token, { start: str(input.start, 40), visitType: str(input.visitType, 60), name: str(input.name, 300), phone });
  // Consent is kept only with a booking that went through, its wording rebuilt on the server.
  if (result.ok && input.smsConsent === true) {
    const h = await headers();
    const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || null;
    await recordBookingConsent(token, phone, ip);
  }
  return result;
}

export async function cancelVisitAction(token: string): Promise<BookingResult> {
  if (typeof token !== "string") return { ok: false, error: BOOKING_COPY.errors.invalid };
  return cancelVisit(token);
}
