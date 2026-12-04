"use server";

import { revalidatePath } from "next/cache";
import { currentCrmUserEmail } from "@/lib/email/session";
import { validateMailboxLimits } from "@/lib/email/mailboxCap";
import { cleanSendWindow } from "@/lib/email/sendWindow";
import { teamTodayISO } from "@/lib/leads/followUp";
import { MAX_BATCH_MAX_LEADS, MAX_BATCH_NOTE, updateMailboxLimits, updateSendSettings } from "@/lib/store/sendSettings";

type Result = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_SAVED = "Couldn't save that. Nothing changed. Try again in a moment.";

function refresh() {
  revalidatePath("/admin/settings");
  revalidatePath("/admin/campaigns");
}

/** The weekday hours campaign email goes out, team time. */
export async function updateSendWindowAction(startHour: number, endHour: number): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change sending hours." };
  const whole = (n: unknown) => typeof n === "number" && Number.isInteger(n);
  if (!whole(startHour) || !whole(endHour) || startHour < 0 || startHour > 23 || endHour < 1 || endHour > 24) return { ok: false, error: "Pick a start and an end hour." };
  if (endHour <= startHour) return { ok: false, error: "The end has to be later than the start." };
  try {
    await updateSendSettings({ window: cleanSendWindow(startHour, endHour) });
    refresh();
    return { ok: true };
  } catch {
    return { ok: false, error: NOT_SAVED };
  }
}

/** One sending address's daily limit, and its gradual increase (ramp: null switches it off). */
export async function updateMailboxLimitsAction(accountId: string, input: unknown): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change sending limits." };
  if (typeof accountId !== "string" || !UUID.test(accountId)) return { ok: false, error: "That address doesn't exist." };
  const limits = validateMailboxLimits(input, teamTodayISO());
  if (typeof limits === "string") return { ok: false, error: limits };
  try {
    const found = await updateMailboxLimits(accountId, limits);
    if (!found) return { ok: false, error: "That address doesn't exist any more. Reload the page." };
    refresh();
    return { ok: true };
  } catch {
    return { ok: false, error: NOT_SAVED };
  }
}

/** How many emails the AI drafts in a batch, and its standing instructions. */
export async function updateBatchDefaultsAction(maxLeads: number, note: string): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change this." };
  if (typeof maxLeads !== "number" || !Number.isInteger(maxLeads) || maxLeads < 1 || maxLeads > MAX_BATCH_MAX_LEADS) return { ok: false, error: `A batch can hold 1 to ${MAX_BATCH_MAX_LEADS} emails.` };
  if (typeof note !== "string" || note.length > MAX_BATCH_NOTE) return { ok: false, error: `Keep the instructions under ${MAX_BATCH_NOTE} characters.` };
  try {
    await updateSendSettings({ batchMaxLeads: maxLeads, batchNote: note.trim() });
    refresh();
    return { ok: true };
  } catch {
    return { ok: false, error: NOT_SAVED };
  }
}
