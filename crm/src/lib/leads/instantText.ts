import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { bookingLinkFor } from "@/lib/booking/server";
import { logActivity } from "@/lib/store/activity";
import { instantReplyText, toE164 } from "@/lib/sms/core";
import { loadSmsEndpoint, recordConsent, sendSms } from "@/lib/sms/send";
import { sourceConsentWording, sourceSmsOptIn } from "@/lib/sms/sourceConsent";
import { unitTitle } from "./instantReplyCore";
import type { NormalizedLead } from "./inboundCore";

// The instant first reply by text (dealer product, step 4), sent beside the email one
// (instantReply.ts) for a lead new to the CRM. Only when the intake point's Texting switch is on AND
// the number has consent on file for that dealer; otherwise the lead gets the email alone, as before.
// Consent from an intake lead exists only when its source said so in an explicit SMS opt-in field
// (lib/sms/sourceConsent.ts): ADF and LeadFlow have no standard one, so most leads have none. Every
// other gate (hours where the buyer is, 3 a day, Guardian's halt, the demo) is sendSms's.

type Db = SupabaseClient<Database>;

/** Records the source's explicit SMS opt-in, if it sent one, for this dealer. Never throws. */
export async function recordSourceConsent(db: Db, endpointId: string, leadId: string, lead: NormalizedLead): Promise<boolean> {
  try {
    const phone = toE164(lead.phone);
    const opt = phone ? sourceSmsOptIn(lead.raw) : null;
    if (!phone || !opt) return false;
    return await recordConsent(db, { phone, endpointId, leadId, source: "lead_source", wording: sourceConsentWording(lead.provider, opt) });
  } catch (err) {
    console.error("[instant-text] source consent not recorded", leadId, err instanceof Error ? err.message : err);
    return false;
  }
}

export interface NewLeadText {
  leadId: string;
  leadLabel: string;
  lead: NormalizedLead;
  endpointId: string;
}

/** Texts a new lead its first reply when texting is on and consent is on file. Never throws. */
export async function textNewLead(db: Db, input: NewLeadText): Promise<void> {
  const { leadId, lead, endpointId } = input;
  try {
    // Kept on file whether or not texting is on yet: the proof is needed the day it is.
    await recordSourceConsent(db, endpointId, leadId, lead);
    const endpoint = await loadSmsEndpoint(db, endpointId);
    // Texting off (the default), or its migration not applied: email only, nothing to say.
    if (!endpoint?.enabled || !endpoint.dealerName || lead.resend) return;
    const to = toE164(lead.phone);
    if (!to) return;
    const body = instantReplyText({
      dealer: endpoint.dealerName,
      firstName: lead.firstName || lead.name.split(" ")[0] || "",
      unit: unitTitle(lead.vehicle),
      bookingLink: await bookingLinkFor(db, leadId, endpointId),
    });
    const sent = await sendSms(db, { endpointId, leadId, to, body, kind: "automated", sentBy: "instant-reply", state: lead.address.region || null });
    const detail = sent.ok ? "instant text sent" : `instant text not sent: ${sent.reason}`;
    await logActivity({ entityType: "lead", entityId: leadId, entityLabel: input.leadLabel, action: "updated", detail: detail.slice(0, 300) }, db);
  } catch (err) {
    console.error("[instant-text] failed", leadId, err instanceof Error ? err.message : err);
  }
}
