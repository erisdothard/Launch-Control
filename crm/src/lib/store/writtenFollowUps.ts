import { getStoreClient, type StoreClient } from "./db";

// Follow-ups a person writes on the Leads page, one per lead (Max, Dec 6: "go down the whole list
// and compose individual emails without sending them yet"). They are ordinary pending
// email_drafts (kind follow_up) marked with written_by, so they also show in the Inbox's Drafts,
// and automatic follow-up sending leaves them alone. "Send all" queues them (queueWrittenFollowUp);
// the follow-up sender sends queued ones spread across the sending hours, within the address's limit.

export interface WrittenFollowUp {
  draftId: string;
  subject: string;
  body: string;
  /** Why the last send failed, when it did. */
  error: string | null;
  /** When "Send all" queued it; it goes out on a later pass. */
  queuedAt: string | null;
}

const CHUNK = 200;

/** The follow-up waiting for each lead: a hand-written one, else one the AI drafted, to start from. */
export async function getWaitingFollowUps(leadIds: string[], client?: StoreClient): Promise<Record<string, WrittenFollowUp>> {
  const supabase = await getStoreClient(client);
  const out: Record<string, WrittenFollowUp & { mine: boolean }> = {};
  for (let i = 0; i < leadIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("email_drafts")
      .select("id, lead_id, subject, body_text, error, written_by, queued_at")
      .eq("status", "pending")
      .eq("kind", "follow_up")
      .in("lead_id", leadIds.slice(i, i + CHUNK))
      .order("updated_at", { ascending: true });
    if (error) throw error;
    for (const row of data ?? []) {
      const mine = !!row.written_by;
      if (out[row.lead_id]?.mine && !mine) continue;
      out[row.lead_id] = { draftId: row.id, subject: row.subject, body: row.body_text, error: row.error, queuedAt: row.queued_at ?? null, mine };
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, { draftId: v.draftId, subject: v.subject, body: v.body, error: v.error, queuedAt: v.queuedAt }]));
}

/** "Re: <subject of the last email we sent them>", so the follow-up reads as part of that thread. */
export async function getFollowUpSubjects(leadIds: string[], client?: StoreClient): Promise<Record<string, string>> {
  const supabase = await getStoreClient(client);
  const out: Record<string, string> = {};
  for (let i = 0; i < leadIds.length; i += CHUNK) {
    const { data, error } = await supabase
      .from("email_messages")
      .select("lead_id, subject")
      .eq("direction", "out")
      .in("lead_id", leadIds.slice(i, i + CHUNK))
      .order("created_at", { ascending: false })
      .limit(CHUNK * 20);
    if (error) throw error;
    for (const row of data ?? []) {
      if (!row.lead_id || out[row.lead_id] !== undefined) continue;
      const subject = (row.subject ?? "").trim();
      out[row.lead_id] = subject ? (/^re:/i.test(subject) ? subject : `Re: ${subject}`) : "";
    }
  }
  return out;
}

export type SaveWrittenResult = { ok: true; draftId: string } | { ok: false; error: string; gone?: boolean };

/**
 * Saves what was typed for one lead. With a draftId it updates that draft while it is still waiting
 * (and marks it as a person's own); without one it makes the lead's draft. A second tab that made
 * one first is found and updated instead of making two.
 */
export async function saveWrittenFollowUp(
  input: { leadId: string; draftId: string | null; to: string; subject: string; body: string; by: string },
  client?: StoreClient
): Promise<SaveWrittenResult> {
  const supabase = await getStoreClient(client);
  const now = new Date().toISOString();
  const patch = { subject: input.subject, body_text: input.body, written_by: input.by, updated_at: now, error: null };

  async function update(id: string): Promise<boolean> {
    const { data, error } = await supabase.from("email_drafts").update(patch).eq("id", id).eq("status", "pending").select("id");
    if (error) throw error;
    return (data ?? []).length > 0;
  }

  if (input.draftId) {
    if (await update(input.draftId)) return { ok: true, draftId: input.draftId };
    return { ok: false, gone: true, error: "This follow-up was sent or discarded somewhere else. Reload to see it." };
  }

  const { data, error } = await supabase
    .from("email_drafts")
    .insert({ lead_id: input.leadId, kind: "follow_up", to_address: input.to, status: "pending", ...patch })
    .select("id")
    .single();
  if (!error && data) return { ok: true, draftId: data.id };
  if (error && error.code !== "23505") throw error;
  // Made a moment ago in another tab: write into that one.
  const { data: existing, error: findError } = await supabase
    .from("email_drafts")
    .select("id")
    .eq("lead_id", input.leadId)
    .eq("status", "pending")
    .not("written_by", "is", null)
    .maybeSingle();
  if (findError) throw findError;
  if (existing && (await update(existing.id))) return { ok: true, draftId: existing.id };
  return { ok: false, error: "Couldn't save. Trying again." };
}

/**
 * Queues one saved hand-written follow-up for the follow-up sender. Only a waiting draft that is a
 * person's own can be queued; returns false when it was sent, discarded or never written by a person.
 */
export async function queueWrittenFollowUp(draftId: string, by: string, client?: StoreClient): Promise<boolean> {
  const supabase = await getStoreClient(client);
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("email_drafts")
    .update({ queued_at: now, queued_by: by, error: null, updated_at: now })
    .eq("id", draftId)
    .eq("status", "pending")
    .not("written_by", "is", null)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}
