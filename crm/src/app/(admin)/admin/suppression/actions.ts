"use server";

import { revalidatePath } from "next/cache";
import { currentCrmUserEmail } from "@/lib/email/session";
import { addSuppression, importSuppression, removeSuppression, type AddResult, type ImportResult } from "@/lib/store/suppression";
import { isSuppressionCategory, isSuppressionKind, manualEntry, MAX_ENTRIES_PER_CALL, type DraftEntry, type SuppressionCategory } from "@/lib/suppression/entries";

const SIGN_IN = "Sign in again to do that.";

function revalidate() {
  revalidatePath("/admin/suppression");
  revalidatePath("/admin/campaigns");
}

export async function addSuppressionAction(input: { kind: string; text: string; category: string; note: string }): Promise<AddResult> {
  const by = await currentCrmUserEmail();
  if (!by) return { ok: false, error: SIGN_IN };
  if (!isSuppressionKind(input.kind) || !isSuppressionCategory(input.category)) return { ok: false, error: "Pick what it is and which list it goes on." };
  // Normalised again here: the browser is never trusted with what's saved.
  const made = manualEntry(input.kind, String(input.text ?? "").slice(0, 320), String(input.note ?? "").trim().slice(0, 1000));
  if ("error" in made) return { ok: false, error: made.error };
  const result = await addSuppression(made.entry, input.category, by);
  if (result.ok) revalidate();
  return result;
}

export async function removeSuppressionAction(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: SIGN_IN };
  try {
    await removeSuppression(id);
  } catch {
    return { ok: false, error: "Couldn't remove it. Try again in a minute." };
  }
  revalidate();
  return { ok: true };
}

export async function importSuppressionAction(
  entries: DraftEntry[],
  category: SuppressionCategory
): Promise<{ ok: true; result: ImportResult } | { ok: false; error: string }> {
  const by = await currentCrmUserEmail();
  if (!by) return { ok: false, error: SIGN_IN };
  if (!isSuppressionCategory(category)) return { ok: false, error: "Pick which list these go on." };
  if (!Array.isArray(entries) || entries.length > MAX_ENTRIES_PER_CALL) return { ok: false, error: "Too many entries in one go." };
  // Re-made from the values, so only the three kinds, plain strings and the three categories get through.
  const clean: DraftEntry[] = [];
  for (const e of entries) {
    if (!e || !isSuppressionKind(e.kind) || typeof e.value !== "string") continue;
    const made = manualEntry(e.kind, e.value, typeof e.note === "string" ? e.note.slice(0, 1000) : "");
    if ("error" in made) continue;
    const label = typeof e.label === "string" && e.label.trim() ? e.label.trim().slice(0, 320) : made.entry.label;
    clean.push({ ...made.entry, label, category: isSuppressionCategory(e.category) ? e.category : null });
  }
  try {
    const result = await importSuppression(clean, category, by);
    revalidate();
    return { ok: true, result };
  } catch {
    return { ok: false, error: "Couldn't save the list. Nothing in this part was saved; try again in a minute." };
  }
}
