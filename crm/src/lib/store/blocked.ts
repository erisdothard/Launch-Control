import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo/mode";
import type { Database } from "@/lib/supabase/types";
import { leadEntries } from "@/lib/suppression/entries";
import type { Lead } from "./types";

// Businesses the team deleted from the CRM. Deleting erases the lead row, and with it the only
// thing that told lead gen "we already have this one", so the next run would find the business
// again. The list lives in system_flags.blocked_companies ({ companies: [...] }); lead gen reads it
// before it keeps a scraped business or drafts a first email (tools/leadgen/leadgen/store.py
// blocked_companies, dedupe.company_keys). Deleting still removes the lead's own emails with it
// (email_messages cascades); to keep the conversation, close the lead as not a fit instead.
export const BLOCKED_KEY = "blocked_companies";

export interface BlockedCompany {
  business_name: string;
  website: string | null;
  domain: string | null;
  email: string;
  phone: string;
  city: string | null;
  blocked_at: string;
}

export function blockedEntry(lead: Lead, now: Date): BlockedCompany {
  return {
    business_name: lead.businessName,
    website: lead.prospect?.website ?? null,
    domain: lead.prospect?.domain ?? null,
    email: lead.email,
    phone: lead.phone,
    city: lead.prospect?.city ?? null,
    blocked_at: now.toISOString(),
  };
}

/**
 * Remember a business as blocked. Uses the service role: the team can read system_flags but not
 * write it. Throws when the list can't be saved, so a delete never goes through unremembered. The
 * demo schema has no system_flags, and a build without the service key (local) has nowhere to
 * write, so both skip.
 */
export async function blockCompany(lead: Lead, by: string): Promise<void> {
  if (isDemoMode()) return;
  const admin = createServiceRoleClient();
  if (!admin) return;
  // system_flags isn't in the generated Database type yet.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = admin as unknown as SupabaseClient<any, any, any>;
  const { data, error } = await db.from("system_flags").select("value").eq("key", BLOCKED_KEY).maybeSingle();
  if (error) throw error;
  const saved = (data?.value as { companies?: unknown } | null)?.companies;
  const companies = [...(Array.isArray(saved) ? saved : []), blockedEntry(lead, new Date())];
  const { error: writeError } = await db
    .from("system_flags")
    .upsert({ key: BLOCKED_KEY, value: { companies }, updated_at: new Date().toISOString(), updated_by: by }, { onConflict: "key" });
  if (writeError) throw writeError;
  // And on the suppression list, so no cold email reaches the business either. "Contacted before",
  // not do-not-contact: deleting is also how a duplicate record goes, and that must not cut off a
  // conversation with the business on its other record. Block is the way to stop all email.
  await suppressBlockedLead(lead, admin, by, "contacted_before");
}

// The suppression list half of a block (migration 20261203000001). A block writes the company, its
// website (unless it's a shared mail provider) and the email as do-not-contact entries with source
// "block", so the send gate stops any email to that business, from any lead or a pasted address,
// at the moment it would go. An entry already on the list from a spreadsheet or by hand is moved to
// do-not-contact but keeps its source, so unblocking never removes what the team added themselves.

type Db = SupabaseClient<Database>;

function entriesFor(lead: Lead) {
  return leadEntries({ businessName: lead.businessName, email: lead.email, domain: lead.prospect?.domain, website: lead.prospect?.website });
}

/**
 * Adds the lead's company, website and email to the suppression list (do-not-contact unless told
 * otherwise). Throws on a database error.
 */
export async function suppressBlockedLead(
  lead: Lead,
  db: Db,
  by: string | null = null,
  category: "do_not_contact" | "contacted_before" = "do_not_contact"
): Promise<void> {
  const entries = entriesFor(lead);
  if (!entries.length) return;
  const rows = entries.map((e) => ({
    kind: e.kind,
    value: e.value,
    label: e.label,
    category,
    note: `${category === "do_not_contact" ? "Blocked" : "Deleted"}: ${lead.businessName}`.slice(0, 1000),
    source: "block",
    created_by: by,
  }));
  const { error } = await db.from("suppression_list").upsert(rows, { onConflict: "kind,value", ignoreDuplicates: true });
  if (error) throw error;
  if (category !== "do_not_contact") return;
  for (const kind of new Set(entries.map((e) => e.kind))) {
    const { error: upgradeError } = await db
      .from("suppression_list")
      .update({ category: "do_not_contact" })
      .eq("kind", kind)
      .in("value", entries.filter((e) => e.kind === kind).map((e) => e.value))
      .neq("category", "do_not_contact");
    if (upgradeError) throw upgradeError;
  }
}

/** Takes off the entries the block added for this lead; ones the team added another way stay. */
export async function unsuppressBlockedLead(lead: Lead, db: Db): Promise<void> {
  const entries = entriesFor(lead);
  for (const kind of new Set(entries.map((e) => e.kind))) {
    const { error } = await db
      .from("suppression_list")
      .delete()
      .eq("source", "block")
      .eq("kind", kind)
      .in("value", entries.filter((e) => e.kind === kind).map((e) => e.value));
    if (error) throw error;
  }
}
