import { cache } from "react";
import { getStoreClient, type StoreClient } from "./db";
import { getMyPrefs } from "./prefs";
import { navLayoutOf } from "@/lib/prefs/uiPrefs";
import { getCompanyInfo } from "./company";
import { getEmailAccounts } from "./messages";
import { buildSteps, progressOf, type OnboardingFacts, type OnboardingFlags, type Progress, type Step } from "@/lib/onboarding/steps";

// The setup checklist's facts, read from live data each time: the company row, the sending
// addresses, how much Training is filled in and whether anyone is on the do-not-contact list.
// Nothing about progress is stored except what a person chose to skip or mark as checked
// (ui_prefs, passed in as `flags`). Runs as the signed-in team member (RLS); the demo reads the
// demo schema through the same client. One business per CRM: there is no tenant to pick.

/** The most Training rows counted; the page itself lists no more than this. */
const MAX_TRAINING_ROWS = 1000;

async function trainingCounts(client: StoreClient): Promise<Record<string, number>> {
  const { data, error } = await client.from("training_items").select("section").limit(MAX_TRAINING_ROWS);
  if (error) throw error;
  const counts: Record<string, number> = {};
  for (const row of data ?? []) counts[row.section] = (counts[row.section] ?? 0) + 1;
  return counts;
}

async function suppressionCount(client: StoreClient): Promise<number> {
  const { count, error } = await client.from("suppression_list").select("id", { count: "exact", head: true });
  if (error) throw error;
  return count ?? 0;
}

export async function getOnboardingFacts(flags: OnboardingFlags, client?: StoreClient): Promise<OnboardingFacts> {
  const supabase = await getStoreClient(client);
  const [company, accounts, training, suppressionEntries] = await Promise.all([
    getCompanyInfo(supabase),
    getEmailAccounts(supabase),
    trainingCounts(supabase),
    suppressionCount(supabase),
  ]);
  return {
    company: { name: company.name, email: company.email },
    mailboxes: {
      working: accounts.filter((a) => a.status === "active").length,
      stopped: accounts.filter((a) => a.status === "needs_reconnect").length,
    },
    training,
    suppressionEntries,
    flags,
  };
}

export interface Onboarding {
  steps: Step[];
  progress: Progress;
}

/** The checklist as it stands right now. Throws when the data can't be read; callers decide what to show. */
export async function getOnboarding(flags: OnboardingFlags, client?: StoreClient): Promise<Onboarding> {
  const steps = buildSteps(await getOnboardingFacts(flags, client));
  return { steps, progress: progressOf(steps) };
}

/**
 * The checklist for the signed-in person, for the places that only mention it (the menu, Today).
 * Null when they are on the classic menu, which has no checklist and so runs none of its queries,
 * or when it can't be read: a reminder must never take the page down with it.
 * Read once per request however many places ask.
 */
export const getMySetup = cache(async (email: string | null | undefined): Promise<Onboarding | null> => {
  if (!email) return null;
  const prefs = await getMyPrefs(email);
  if (navLayoutOf(prefs) !== "setup") return null;
  return getOnboarding(prefs.onboarding).catch(() => null);
});
