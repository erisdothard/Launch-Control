"use server";

import { revalidatePath } from "next/cache";
import { currentCrmUserEmail } from "@/lib/email/session";
import { getLeadById } from "@/lib/store/leads";
import { saveWrittenFollowUp, type SaveWrittenResult } from "@/lib/store/writtenFollowUps";

const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;

/** Autosave for one lead's follow-up on the Leads page. Nothing is sent from here. */
export async function saveFollowUpAction(leadId: string, draftId: string | null, subject: string, body: string): Promise<SaveWrittenResult> {
  const by = await currentCrmUserEmail();
  if (!by) return { ok: false, error: "Sign in again to save your changes." };
  if (!isStr(leadId, 100) || (draftId !== null && !isStr(draftId, 100)) || !isStr(subject, 1000) || !isStr(body, 50_000)) {
    return { ok: false, error: "Something in that follow-up isn't valid. Reload the page and try again." };
  }
  const lead = await getLeadById(leadId);
  if (!lead) return { ok: false, gone: true, error: "This lead was deleted." };
  if (!lead.email) return { ok: false, error: "This lead has no email address. Add one on the lead page." };
  try {
    const result = await saveWrittenFollowUp({ leadId, draftId, to: lead.email, subject, body, by });
    if (result.ok) revalidatePath("/admin/inbox");
    return result;
  } catch {
    return { ok: false, error: "Couldn't save. Trying again." };
  }
}
