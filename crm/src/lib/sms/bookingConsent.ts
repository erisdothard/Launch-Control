import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo/mode";
import { bookingSecret } from "@/lib/booking/server";
import { readBookingToken } from "@/lib/booking/token";
import { toE164 } from "./core";
import { CONSENT_FORM_VERSION, smsConsentWording } from "./consentWording";
import { loadSmsEndpoint, recordConsent } from "./send";

// SMS consent on the booking page (app/book/[token]): the one buyer-facing form this CRM serves. The
// unchecked, optional box shows only when the dealer's Texting switch is on, naming the dealer. The
// wording stored is rebuilt here from the dealer's settings (never taken from the browser), with the
// time, the IP address and the form version, as the research's record list asks.

export interface BookingConsentView {
  brand: string;
  privacyUrl: string | null;
  termsUrl: string | null;
}

/** What the booking page's SMS box shows, or null when texting is off for the link's dealer. Never throws. */
export async function bookingConsentView(token: string): Promise<BookingConsentView | null> {
  try {
    if (isDemoMode()) return null;
    const target = readBookingToken(token, bookingSecret());
    const admin = createServiceRoleClient();
    if (!target || !admin) return null;
    const endpoint = await loadSmsEndpoint(admin, target.endpointId);
    if (!endpoint?.enabled || !endpoint.active || !endpoint.dealerName) return null;
    return { brand: endpoint.dealerName, privacyUrl: endpoint.privacyUrl, termsUrl: endpoint.termsUrl };
  } catch (err) {
    console.error("[sms] booking consent not shown", err instanceof Error ? err.message : err);
    return null;
  }
}

/** Records the ticked box after a booking went through. Never throws; false when nothing was kept. */
export async function recordBookingConsent(token: string, phone: string, ip: string | null): Promise<boolean> {
  try {
    const view = await bookingConsentView(token);
    const target = readBookingToken(token, bookingSecret());
    const admin = createServiceRoleClient();
    const e164 = toE164(phone);
    if (!view || !target || !admin || !e164) return false;
    return await recordConsent(admin, {
      phone: e164,
      endpointId: target.endpointId,
      leadId: target.leadId,
      source: "booking_page",
      wording: smsConsentWording(view),
      formVersion: CONSENT_FORM_VERSION,
      ip,
    });
  } catch (err) {
    console.error("[sms] booking consent not recorded", err instanceof Error ? err.message : err);
    return false;
  }
}
