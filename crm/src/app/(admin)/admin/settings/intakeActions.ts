"use server";

import { revalidatePath } from "next/cache";
import { currentCrmUserEmail } from "@/lib/email/session";
import {
  DEALER_NAME_MAX,
  INTAKE_LABEL_MAX,
  REPLY_NOTE_MAX,
  createIntakeEndpoint,
  getIntakeReplySettings,
  setIntakeEndpointActive,
  updateIntakeReplySettings,
} from "@/lib/store/leadIntake";
import { getEmailAccounts } from "@/lib/store/messages";

type Result = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_SAVED = "Couldn't save that. Nothing changed. Try again in a moment.";

/** A new intake URL, named for the dealer or source that will post to it. */
export async function createIntakeEndpointAction(label: string): Promise<Result> {
  const email = await currentCrmUserEmail();
  if (!email) return { ok: false, error: "Sign in again to add an intake address." };
  const name = typeof label === "string" ? label.replace(/\s+/g, " ").trim() : "";
  if (!name) return { ok: false, error: "Name it after the dealer or the source, so you can tell them apart." };
  if (name.length > INTAKE_LABEL_MAX) return { ok: false, error: `Keep the name under ${INTAKE_LABEL_MAX} characters.` };
  try {
    await createIntakeEndpoint(name, email);
    revalidatePath("/admin/settings");
    return { ok: true };
  } catch {
    return { ok: false, error: NOT_SAVED };
  }
}

/** Turns an intake URL off (anything posting to it is refused) or back on. */
export async function setIntakeEndpointActiveAction(id: string, active: boolean): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change this." };
  if (typeof id !== "string" || !UUID.test(id) || typeof active !== "boolean") return { ok: false, error: "That intake address doesn't exist." };
  try {
    const found = await setIntakeEndpointActive(id, active);
    if (!found) return { ok: false, error: "That intake address doesn't exist any more. Reload the page." };
    revalidatePath("/admin/settings");
    return { ok: true };
  } catch {
    return { ok: false, error: NOT_SAVED };
  }
}

const NOT_READY = "Instant reply needs the database update (migration 20261208000004) first.";
const GONE = "That intake address doesn't exist any more. Reload the page.";

/** Instant reply on (the first reply is sent at once) or off (it waits as a draft in Today). Saved on toggle. */
export async function setIntakeAutoReplyAction(id: string, on: boolean): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change this." };
  if (typeof id !== "string" || !UUID.test(id) || typeof on !== "boolean") return { ok: false, error: "That intake address doesn't exist." };
  try {
    if (on) {
      // Sending needs someone to speak for and an address to send from; say so rather than half-work.
      const current = await getIntakeReplySettings(id);
      if (!current) return { ok: false, error: GONE };
      if (!current.dealerName.trim()) return { ok: false, error: "Save the dealer name first: every reply signs as their team." };
      if (!current.sendAccountId) return { ok: false, error: "Save a sending address first." };
    }
    if (!(await updateIntakeReplySettings(id, { autoReply: on }))) return { ok: false, error: GONE };
    revalidatePath("/admin/settings");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: missingColumn(err) ? NOT_READY : NOT_SAVED };
  }
}

export interface ReplySettingsInput {
  dealerName: string;
  sendAccountId: string;
  replyNote: string;
}

/** The dealer name, sending address and the dealer's notes for the reply writer. */
export async function saveIntakeReplySettingsAction(id: string, input: ReplySettingsInput): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change this." };
  if (typeof id !== "string" || !UUID.test(id) || !input || typeof input !== "object") return { ok: false, error: "That intake address doesn't exist." };
  const dealerName = typeof input.dealerName === "string" ? input.dealerName.replace(/\s+/g, " ").trim() : "";
  const replyNote = typeof input.replyNote === "string" ? input.replyNote.replace(/\r\n?/g, "\n").trim() : "";
  const accountId = typeof input.sendAccountId === "string" ? input.sendAccountId.trim() : "";
  if (dealerName.length > DEALER_NAME_MAX) return { ok: false, error: `Keep the dealer name under ${DEALER_NAME_MAX} characters.` };
  if (replyNote.length > REPLY_NOTE_MAX) return { ok: false, error: `Keep the notes under ${REPLY_NOTE_MAX} characters.` };
  if (accountId && !UUID.test(accountId)) return { ok: false, error: "Pick a sending address from the list." };
  try {
    if (accountId) {
      const accounts = await getEmailAccounts();
      if (!accounts.some((a) => a.id === accountId && a.status !== "disabled")) return { ok: false, error: "That sending address isn't connected any more. Pick another." };
    }
    const current = await getIntakeReplySettings(id);
    if (!current) return { ok: false, error: GONE };
    // Instant reply can't stay on without the two things it needs: it goes off (the screen says so).
    const turnOff = current.autoReply && (!dealerName || !accountId);
    await updateIntakeReplySettings(id, { dealerName, sendAccountId: accountId || null, replyNote, ...(turnOff && { autoReply: false }) });
    revalidatePath("/admin/settings");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: missingColumn(err) ? NOT_READY : NOT_SAVED };
  }
}

function missingColumn(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "42703" || code === "PGRST204";
}
