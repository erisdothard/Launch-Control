// What a campaign made out of another one must take with it. When only the approved emails of a
// draft are sent, they move to a new campaign; when a campaign is duplicated, the copy starts from
// its words and its list. Either way the new campaign is the one that sends, so limits and
// exclusions that stay behind on the old row stop protecting anyone.
//
// No app imports: the store calls these with its own client and node's test runner calls them with
// a stand-in.
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The limits a split-off campaign inherits from the draft it came from (columns from migration
 * 20261205000012): the most people it emails, the AI's instructions for rewrites, and the bounces a
 * person has already seen. Only columns the source row actually has are returned, so the insert
 * still works on a database the migration hasn't reached.
 */
export function inheritedLimits(source: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of ["max_leads", "agent_note", "bounces_acknowledged"]) {
    if (key in source && source[key] !== undefined) out[key] = source[key];
  }
  return out;
}

interface LeaveOutRow {
  kind: string;
  value: string;
  label: string;
  created_by: string | null;
}

// PostgREST: relation not in the schema cache; Postgres: undefined table.
const NO_TABLE = new Set(["PGRST205", "42P01"]);
const PAGE = 1000;
const WRITE = 500;

/**
 * Copies one campaign's leave-out list (campaign_suppressions, migration 20261205000010) onto
 * another. A copy, not a move: the campaign it came from still needs its own. Returns how many
 * entries the source has. A database without the table has no list to copy (0); any other failure
 * throws, so the caller never lets the new campaign send without the exclusions.
 */
export async function copyLeaveOutList(db: SupabaseClient, fromCampaignId: string, toCampaignId: string): Promise<number> {
  const entries: LeaveOutRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .from("campaign_suppressions")
      .select("kind, value, label, created_by")
      .eq("campaign_id", fromCampaignId)
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) {
      if (NO_TABLE.has(error.code ?? "")) return 0;
      throw error;
    }
    entries.push(...((data ?? []) as LeaveOutRow[]));
    if (!data || data.length < PAGE) break;
  }
  for (let i = 0; i < entries.length; i += WRITE) {
    const rows = entries.slice(i, i + WRITE).map((e) => ({ campaign_id: toCampaignId, kind: e.kind, value: e.value, label: e.label, created_by: e.created_by }));
    const { error } = await db.from("campaign_suppressions").upsert(rows, { onConflict: "campaign_id,kind,value", ignoreDuplicates: true });
    if (error) throw error;
  }
  return entries.length;
}
