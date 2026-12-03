// The suppression list (migration 20261203000001): companies, websites and addresses the CRM must
// not email, or not cold-email. The send gate (send_block_reason, lib/email/optOut.ts) reads it on
// every send; adding an entry also takes any queued first email it now blocks off its campaign
// (the suppression_list_apply trigger). Runs as the signed-in team member (RLS); the demo points at
// demo.suppression_list through the same client.
import { getStoreClient, type StoreClient } from "./db";
import {
  entryKey,
  isSuppressionCategory,
  isSuppressionKind,
  type DraftEntry,
  type SuppressionCategory,
  type SuppressionKind,
} from "@/lib/suppression/entries";

export interface SuppressionEntry {
  id: string;
  kind: SuppressionKind;
  value: string;
  label: string;
  category: SuppressionCategory;
  note: string;
  source: "manual" | "csv" | "block";
  createdBy: string | null;
  createdAt: string;
}

export interface SuppressionFilter {
  category?: SuppressionCategory | null;
  search?: string;
}

export interface SuppressionPage {
  entries: SuppressionEntry[];
  /** How many match the filter, which can be more than the entries shown. */
  matching: number;
  counts: Record<SuppressionCategory, number>;
}

/** The most rows one screen lists; search narrows the rest. */
export const SUPPRESSION_PAGE_SIZE = 500;
/** Rows per insert. The database checks every queued email once per insert, so fewer, larger batches. */
const CHUNK = 500;
const MAX_LISTED_FAILURES = 50;

type Row = {
  id: string;
  kind: string;
  value: string;
  label: string;
  category: string;
  note: string;
  source: string;
  created_by: string | null;
  created_at: string;
};

function toEntry(r: Row): SuppressionEntry {
  return {
    id: r.id,
    kind: isSuppressionKind(r.kind) ? r.kind : "company",
    value: r.value,
    label: r.label || r.value,
    category: isSuppressionCategory(r.category) ? r.category : "do_not_contact",
    note: r.note,
    source: r.source === "csv" || r.source === "block" ? r.source : "manual",
    createdBy: r.created_by,
    createdAt: r.created_at,
  };
}

/** PostgREST or() filters split on commas and parentheses; a search term never carries them. */
function searchTerm(text: string): string {
  return text.replace(/[,()*%\\"]/g, " ").trim().slice(0, 100);
}

export async function listSuppression(filter: SuppressionFilter = {}, client?: StoreClient): Promise<SuppressionPage> {
  const supabase = await getStoreClient(client);
  let q = supabase
    .from("suppression_list")
    .select("id, kind, value, label, category, note, source, created_by, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .order("label", { ascending: true })
    .limit(SUPPRESSION_PAGE_SIZE);
  if (filter.category) q = q.eq("category", filter.category);
  const term = searchTerm(filter.search ?? "");
  if (term) q = q.or(`label.ilike.*${term}*,value.ilike.*${term}*,note.ilike.*${term}*`);
  const counted = (category: SuppressionCategory) =>
    supabase.from("suppression_list").select("id", { count: "exact", head: true }).eq("category", category);
  const [list, dnc, existing, before] = await Promise.all([q, counted("do_not_contact"), counted("existing_relationship"), counted("contacted_before")]);
  if (list.error) throw list.error;
  return {
    entries: (list.data ?? []).map(toEntry),
    matching: list.count ?? list.data?.length ?? 0,
    counts: { do_not_contact: dnc.count ?? 0, existing_relationship: existing.count ?? 0, contacted_before: before.count ?? 0 },
  };
}

/** The database's own words for a refused row, without its table-name prefix. */
export function dbMessage(error: { message?: string } | null | undefined): string {
  return (error?.message ?? "The database refused it.").replace(/^suppression_list:\s*/, "");
}

/** Queued first emails taken off a campaign so far; null when it can't tell. */
async function skippedCount(supabase: StoreClient): Promise<number | null> {
  const { count, error } = await supabase.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("status", "skipped");
  return error ? null : (count ?? 0);
}

export interface AddResult {
  ok: boolean;
  error?: string;
  /** False when the same company, website or email was on the list already. */
  added?: boolean;
  /** Queued emails this took off a campaign; null when it couldn't count. */
  taken?: number | null;
}

export async function addSuppression(
  entry: DraftEntry,
  category: SuppressionCategory,
  createdBy: string | null,
  client?: StoreClient
): Promise<AddResult> {
  const supabase = await getStoreClient(client);
  const before = await skippedCount(supabase);
  const { data, error } = await supabase
    .from("suppression_list")
    .upsert(
      { kind: entry.kind, value: entry.value, label: entry.label, note: entry.note, category, source: "manual", created_by: createdBy },
      { onConflict: "kind,value", ignoreDuplicates: true }
    )
    .select("id");
  if (error) return { ok: false, error: dbMessage(error) };
  const after = before === null ? null : await skippedCount(supabase);
  return { ok: true, added: Boolean(data?.length), taken: before === null || after === null ? null : Math.max(0, after - before) };
}

export async function removeSuppression(id: string, client?: StoreClient): Promise<void> {
  const supabase = await getStoreClient(client);
  const { error } = await supabase.from("suppression_list").delete().eq("id", id);
  if (error) throw error;
}

export interface ImportFailure {
  /** What was being saved: "Rows 501 to 1,000", or one entry's label. */
  what: string;
  why: string;
}

export interface ImportResult {
  /** New entries saved. */
  saved: number;
  /** Already on the list (same kind and value). */
  existing: number;
  failures: ImportFailure[];
  /** Queued emails taken off a campaign; null when it couldn't count. */
  taken: number | null;
}

/**
 * Saves a file's entries in batches, skipping any already on the list. A batch the database
 * refuses is retried one entry at a time, so one bad row costs only itself, and each refusal is
 * reported with the entry and the reason.
 */
export async function importSuppression(
  entries: DraftEntry[],
  fileCategory: SuppressionCategory,
  createdBy: string | null,
  client?: StoreClient
): Promise<ImportResult> {
  const supabase = await getStoreClient(client);
  const seen = new Set<string>();
  const rows = entries
    .filter((e) => isSuppressionKind(e.kind) && e.value && !seen.has(entryKey(e)) && seen.add(entryKey(e)))
    .map((e) => ({
      kind: e.kind,
      value: e.value.slice(0, 320),
      label: e.label.slice(0, 320),
      note: e.note.slice(0, 1000),
      category: e.category ?? fileCategory,
      source: "csv",
      created_by: createdBy,
    }));
  const result: ImportResult = { saved: 0, existing: 0, failures: [], taken: null };
  let failed = 0;
  const before = await skippedCount(supabase);

  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const { data, error } = await supabase.from("suppression_list").upsert(chunk, { onConflict: "kind,value", ignoreDuplicates: true }).select("id");
    if (!error) {
      result.saved += data?.length ?? 0;
      result.existing += chunk.length - (data?.length ?? 0);
      continue;
    }
    // The database refused this batch: save it one entry at a time to find the one(s) it won't take.
    for (const row of chunk) {
      const one = await supabase.from("suppression_list").upsert(row, { onConflict: "kind,value", ignoreDuplicates: true }).select("id");
      if (one.error) {
        failed += 1;
        if (result.failures.length < MAX_LISTED_FAILURES) result.failures.push({ what: row.label || row.value, why: dbMessage(one.error) });
      } else if (one.data?.length) result.saved += 1;
      else result.existing += 1;
    }
  }
  if (failed > result.failures.length) {
    result.failures.push({ what: "Others", why: `${(failed - result.failures.length).toLocaleString("en-US")} more weren't saved for reasons like the ones above.` });
  }
  const after = before === null ? null : await skippedCount(supabase);
  result.taken = before === null || after === null ? null : Math.max(0, after - before);
  return result;
}

/** Someone the CRM already won't email without being on this list: an unsubscribe, a bounce, or a
 *  lead marked do-not-contact. Shown on the screen so the team sees everyone who is blocked. */
export interface AutomaticBlock {
  key: string;
  who: string;
  email: string | null;
  why: "Unsubscribed" | "Bounced" | "Asked not to be contacted" | "On the do-not-contact list";
  leadId: string | null;
  since: string | null;
}

const AUTO_LIMIT = 1000;

export async function listAutomaticBlocks(client?: StoreClient): Promise<AutomaticBlock[]> {
  const supabase = await getStoreClient(client);
  const [supp, leads] = await Promise.all([
    supabase.from("email_suppressions").select("email, reason, created_at").order("created_at", { ascending: false }).limit(AUTO_LIMIT),
    supabase.from("leads").select("id, business_name, email, created_at").eq("do_not_contact", true).order("created_at", { ascending: false }).limit(AUTO_LIMIT),
  ]);
  if (supp.error) throw new Error(`listAutomaticBlocks: ${supp.error.message}`);
  if (leads.error) throw new Error(`listAutomaticBlocks: ${leads.error.message}`);

  const out: AutomaticBlock[] = [];
  const seen = new Set<string>();
  for (const l of leads.data ?? []) {
    const email = l.email ? l.email.toLowerCase() : null;
    if (email) seen.add(email);
    out.push({ key: `lead:${l.id}`, who: l.business_name || email || "A lead", email, why: "Asked not to be contacted", leadId: l.id, since: null });
  }
  for (const s of supp.data ?? []) {
    const email = s.email.toLowerCase();
    if (seen.has(email)) continue;
    seen.add(email);
    const why = s.reason === "bounce" ? "Bounced" : s.reason === "opt_out" ? "Unsubscribed" : "On the do-not-contact list";
    out.push({ key: `email:${email}`, who: email, email, why, leadId: null, since: s.created_at });
  }
  return out;
}
