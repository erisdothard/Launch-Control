"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { currentCrmUserEmail } from "@/lib/email/session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { MANUAL_MAX } from "@/lib/sms/core";
import { endpointIdForLead, sendSms } from "@/lib/sms/send";
import { logActivity } from "@/lib/store/activity";

// The lead page's text box. A person's text passes the same gate as an automated one (sendSms):
// Texting on for the dealer, the server set up, consent on file, 8 a.m.-8 p.m. where the buyer is,
// Guardian's halt clear, never from the demo. The daily cap of 3 holds too, unless the buyer texted
// in the last 24 hours (then it's a conversation).

type Result = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function sendLeadTextAction(leadId: string, body: string): Promise<Result> {
  const email = await currentCrmUserEmail();
  if (!email) return { ok: false, error: "Sign in again to send." };
  if (typeof leadId !== "string" || !UUID.test(leadId)) return { ok: false, error: "That lead doesn't exist." };
  const text = typeof body === "string" ? body.replace(/\r\n?/g, "\n").trim() : "";
  if (!text) return { ok: false, error: "Write the text first." };
  if (text.length > MANUAL_MAX) return { ok: false, error: `Keep it to ${MANUAL_MAX} characters.` };

  const supabase = await createServerSupabaseClient();
  const db = supabase as unknown as SupabaseClient;
  const { data: lead, error } = await supabase.from("leads").select("id, business_name, phone").eq("id", leadId).maybeSingle();
  if (error || !lead) return { ok: false, error: "That lead doesn't exist any more." };
  let endpointId: string | null;
  try {
    endpointId = await endpointIdForLead(db, leadId);
  } catch {
    return { ok: false, error: "Couldn't read the lead's dealer. Try again in a moment." };
  }
  if (!endpointId) return { ok: false, error: "This lead didn't come in through a dealer's intake address, so there's no number to text from." };

  const sent = await sendSms(supabase, { endpointId, leadId, to: lead.phone, body: text, kind: "manual", sentBy: email });
  revalidatePath(`/admin/leads/${leadId}`);
  if (!sent.ok) return { ok: false, error: sent.reason };
  await logActivity({ entityType: "lead", entityId: leadId, entityLabel: lead.business_name, action: "updated", detail: "text sent" });
  return { ok: true };
}
