"use server";

import { revalidatePath } from "next/cache";
import { currentCrmUserEmail } from "@/lib/email/session";
import { addTraining, deleteTraining, starApprovedEmail, unstarApprovedEmail, updateTraining } from "@/lib/store/training";
import { cleanTrainingInput } from "@/lib/training/sections";

const SIGN_IN = "Sign in again to do that.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TrainingActionResult = { ok: true; id?: string } | { ok: false; error: string };

export interface TrainingInput {
  section: string;
  title?: string;
  body: string;
  note?: string;
  kind?: string | null;
  industry?: string;
}

export async function addTrainingAction(input: TrainingInput): Promise<TrainingActionResult> {
  const by = await currentCrmUserEmail();
  if (!by) return { ok: false, error: SIGN_IN };
  // Rebuilt from the values here: the browser is never trusted with what's saved.
  const clean = cleanTrainingInput(input ?? {});
  if ("error" in clean) return { ok: false, error: clean.error };
  const result = await addTraining(clean.draft, "manual", by);
  if (result.ok) revalidatePath("/admin/training");
  return result;
}

export async function updateTrainingAction(id: string, input: TrainingInput): Promise<TrainingActionResult> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: SIGN_IN };
  if (!UUID.test(String(id))) return { ok: false, error: "That entry doesn't exist." };
  const clean = cleanTrainingInput(input ?? {});
  if ("error" in clean) return { ok: false, error: clean.error };
  const { title, body, note, kind, industry } = clean.draft;
  const result = await updateTraining(id, { title, body, note, kind, industry });
  if (result.ok) revalidatePath("/admin/training");
  return result;
}

export async function deleteTrainingAction(id: string): Promise<TrainingActionResult> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: SIGN_IN };
  if (!UUID.test(String(id))) return { ok: false, error: "That entry doesn't exist." };
  try {
    await deleteTraining(id);
  } catch {
    return { ok: false, error: "Couldn't delete it. Try again in a minute." };
  }
  revalidatePath("/admin/training");
  return { ok: true };
}

/** Star (copy into good examples) or unstar an approved campaign email. */
export async function starApprovedAction(recipientId: string, star: boolean): Promise<TrainingActionResult> {
  const by = await currentCrmUserEmail();
  if (!by) return { ok: false, error: SIGN_IN };
  if (!UUID.test(String(recipientId))) return { ok: false, error: "That email doesn't exist." };
  try {
    if (!star) {
      await unstarApprovedEmail(recipientId);
      revalidatePath("/admin/training");
      return { ok: true };
    }
    const result = await starApprovedEmail(recipientId, by);
    if (result.ok) revalidatePath("/admin/training");
    return result;
  } catch {
    return { ok: false, error: "Couldn't change it. Try again in a minute." };
  }
}
