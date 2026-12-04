"use server";

import { revalidatePath } from "next/cache";
import { currentTeamMember } from "@/lib/auth/member";
import { REVIEW_STEPS, SKIPPABLE_STEPS, isStepKey } from "@/lib/onboarding/steps";
import { saveOnboardingFlag, type SavedWhere } from "@/lib/store/prefs";

export type FlagResult = { ok: true; where: SavedWhere } | { ok: false; error: string };

/**
 * Sets a step aside ("skipped") or marks it as looked over ("reviewed"), or undoes either, for the
 * signed-in person. Only the steps that allow each are accepted; everything else on the checklist
 * is worked out from live data and can't be ticked by hand.
 */
export async function setStepFlagAction(kind: unknown, step: unknown, on: unknown): Promise<FlagResult> {
  const me = await currentTeamMember();
  if (!me) return { ok: false, error: "Sign in again to do that." };
  if ((kind !== "skipped" && kind !== "reviewed") || !isStepKey(step) || typeof on !== "boolean") return { ok: false, error: "That step can't be changed that way." };
  const allowed = kind === "skipped" ? SKIPPABLE_STEPS : REVIEW_STEPS;
  if (!allowed.includes(step)) return { ok: false, error: "That step can't be changed that way." };
  const where = await saveOnboardingFlag(me.email, kind, step, on);
  revalidatePath("/", "layout");
  return { ok: true, where };
}
