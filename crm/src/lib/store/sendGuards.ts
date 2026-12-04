// What the campaign sender's own checks read from the database (rules: lib/campaigns/sendChecks.ts,
// queueConflict.ts and lib/email/recipientCheck.ts). The same reads serve the composer and the
// hand-off, so "why wasn't this sent" has one answer wherever it is asked.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/lib/supabase/types";
import { isHardBounce } from "@/lib/email/deliverability";
import { queueConflict, queueVerdict, type QueuedRow, type QueueSubject, type QueueVerdict } from "@/lib/campaigns/queueConflict";
import { followUpStepCount } from "@/lib/campaigns/followUps";
import { isPastCap, type BounceCounts } from "@/lib/campaigns/sendChecks";
import { likeLiteral as literal } from "@/lib/email/exactAddress";
import type { OtherRecipient, RecipientFacts } from "@/lib/email/recipientCheck";

type Client = SupabaseClient<Database>;

const PAGE = 1000;
/**
 * The most values in one in() filter. The list travels in the request's address, and a few hundred
 * email addresses make it longer than the API accepts: the read then fails outright.
 */
export const IN_CHUNK = 50;

interface QueueCampaign {
  name: string;
  status: string;
  started_at: string | null;
  created_at: string;
  follow_up_after_days: number | null;
  follow_up_body: string | null;
  more_follow_ups: Json;
  /** From migration 20261205000012; absent on a database it hasn't reached. */
  max_leads?: number | null;
}

interface QueueRowRaw {
  id: string;
  email: string;
  campaign_id: string;
  status: string;
  sent_at: string | null;
  replied_at: string | null;
  step: number;
  created_at: string;
  email_campaigns: QueueCampaign | null;
}

// Every campaign column: max_leads exists only once its migration is applied, and naming a column
// the database doesn't have would fail the whole read.
const QUEUE_SELECT = "id, email, campaign_id, status, sent_at, replied_at, step, created_at, email_campaigns!inner(*)";

function toQueuedRow(r: QueueRowRaw): QueuedRow | null {
  const c = r.email_campaigns;
  if (!c) return null;
  return {
    recipientId: r.id,
    campaignId: r.campaign_id,
    campaignName: c.name,
    campaignStatus: c.status,
    campaignStartedAt: c.started_at,
    campaignCreatedAt: c.created_at,
    status: r.status,
    sentAt: r.sent_at,
    repliedAt: r.replied_at,
    step: r.step,
    // The sender's own count (it drops blank and malformed steps), so an address never reads as
    // "follow-up still to come" for a step that will not be sent.
    followUps: followUpStepCount(c),
    createdAt: r.created_at,
  };
}

/**
 * Whether a queued email in a campaign with a maximum is past it (isPastCap): the campaign's first
 * emails already out, plus everything queued at or before this row. Throws when it can't count.
 */
async function pastCap(admin: Client, raw: QueueRowRaw): Promise<boolean> {
  const max = raw.email_campaigns?.max_leads;
  if (typeof max !== "number" || max < 1) return false;
  const [sent, queued] = await Promise.all([
    admin.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", raw.campaign_id).eq("status", "sent"),
    admin.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", raw.campaign_id).eq("status", "pending").is("sent_at", null).lte("created_at", raw.created_at),
  ]);
  if (sent.error) throw sent.error;
  if (queued.error) throw queued.error;
  return isPastCap(max, sent.count ?? 0, queued.count ?? 0);
}

/**
 * Why this address already has an email waiting somewhere else, and whether this one should wait
 * for it (the other campaign is paused or at its maximum) rather than be left out; null when
 * nothing is in the way. Throws when it can't check, so the sender leaves the email for its next
 * pass instead of guessing.
 */
export async function queueVerdictFor(admin: Client, email: string, subject: QueueSubject, includeDrafts = false): Promise<QueueVerdict | null> {
  const address = email.trim().toLowerCase();
  const [rows, drafts] = await Promise.all([
    admin.from("campaign_recipients").select(QUEUE_SELECT).ilike("email", literal(address)).in("status", ["pending", "sent"]).limit(200),
    admin.from("email_drafts").select("id").ilike("to_address", literal(address)).eq("status", "pending").limit(1),
  ]);
  if (rows.error) throw rows.error;
  if (drafts.error) throw drafts.error;
  const queued: QueuedRow[] = [];
  for (const raw of (rows.data as unknown as QueueRowRaw[]).filter((r) => r.email.trim().toLowerCase() === address)) {
    const row = toQueuedRow(raw);
    if (!row) continue;
    // Only another live campaign's queued email can be stuck behind that campaign's maximum.
    const couldBeStuck = row.status === "pending" && !row.sentAt && row.campaignId !== subject.campaignId && ["scheduled", "sending"].includes(row.campaignStatus);
    queued.push(couldBeStuck ? { ...row, capHeld: await pastCap(admin, raw) } : row);
  }
  return queueVerdict(subject, queued, { inboxDraft: drafts.data.length > 0, includeDrafts });
}

/** queueVerdictFor's sentence alone. */
export async function queueConflictFor(admin: Client, email: string, subject: QueueSubject, includeDrafts = false): Promise<string | null> {
  return (await queueVerdictFor(admin, email, subject, includeDrafts))?.reason ?? null;
}

/**
 * Every address that already has an email waiting, with why: for building a list (the composer) and
 * for the hand-off. `exceptCampaignId` leaves out a campaign's own rows (the draft being sent).
 */
export async function getQueuedAddresses(admin: Client, exceptCampaignId: string | null = null): Promise<Map<string, string>> {
  const byEmail = new Map<string, QueuedRow[]>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin
      .from("campaign_recipients")
      .select(QUEUE_SELECT)
      .in("status", ["pending", "sent"])
      .is("replied_at", null)
      .in("email_campaigns.status", ["draft", "scheduled", "sending", "paused", "sent"])
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw error;
    for (const raw of data as unknown as QueueRowRaw[]) {
      const row = toQueuedRow(raw);
      if (!row || row.campaignId === exceptCampaignId) continue;
      const key = raw.email.trim().toLowerCase();
      byEmail.set(key, [...(byEmail.get(key) ?? []), row]);
    }
    if (data.length < PAGE) break;
  }
  const { data: drafts, error: draftError } = await admin.from("email_drafts").select("to_address").eq("status", "pending").limit(5000);
  if (draftError) throw draftError;
  const drafted = new Set(drafts.map((d) => d.to_address.trim().toLowerCase()));

  const out = new Map<string, string>();
  for (const email of new Set([...byEmail.keys(), ...drafted])) {
    const why = queueConflict({ recipientId: null, campaignId: exceptCampaignId }, byEmail.get(email) ?? [], { inboxDraft: drafted.has(email), includeDrafts: true });
    if (why) out.set(email, why);
  }
  return out;
}

/** First emails a campaign has sent, and how many of its addresses bounced. */
export async function campaignBounceCounts(admin: Client, campaignId: string): Promise<Omit<BounceCounts, "acknowledged">> {
  const rows: { email: string; status: string; error: string | null }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin.from("campaign_recipients").select("email, status, error").eq("campaign_id", campaignId).in("status", ["sent", "failed"]).order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) break;
  }
  const sentTo = rows.filter((r) => r.status === "sent").map((r) => r.email.trim().toLowerCase());
  // Refused on the spot as a dead address.
  const bounced = new Set(rows.filter((r) => r.status === "failed" && isHardBounce(r.error ?? "")).map((r) => r.email.trim().toLowerCase()));
  // Reported dead after it was sent (the worker reads the bounce notices and suppresses the address).
  // A few addresses at a time: a whole list in one request is refused, and the campaign would
  // then send nothing, pass after pass.
  const unique = [...new Set(sentTo)];
  for (let i = 0; i < unique.length; i += IN_CHUNK) {
    const { data, error } = await admin.from("email_suppressions").select("email").eq("reason", "bounce").in("email", unique.slice(i, i + IN_CHUNK));
    if (error) throw error;
    for (const s of data) bounced.add(s.email.toLowerCase());
  }
  const late = sentTo.filter((e) => bounced.has(e)).length;
  return { sent: sentTo.length - late, bounced: bounced.size };
}

export interface CampaignPeer extends OtherRecipient {
  id: string;
}

function mergeValue(merge: Json, key: string): string {
  const v = merge && typeof merge === "object" && !Array.isArray(merge) ? (merge as Record<string, unknown>)[key] : "";
  return typeof v === "string" ? v : "";
}

/** A recipient's merge values as the facts the mix-up check compares against. */
export function factsFromMerge(merge: Json): RecipientFacts {
  const fullName = mergeValue(merge, "full_name");
  return {
    company: mergeValue(merge, "company"),
    firstName: mergeValue(merge, "first_name") || fullName.split(/\s+/)[0] || "",
    fullName,
    city: mergeValue(merge, "city"),
    website: mergeValue(merge, "website"),
  };
}

/** Everyone on a campaign, as company and first name: who an email could have been mixed up with. */
export async function campaignPeers(admin: Client, campaignId: string): Promise<CampaignPeer[]> {
  const out: CampaignPeer[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await admin.from("campaign_recipients").select("id, merge").eq("campaign_id", campaignId).order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    for (const r of data) {
      const f = factsFromMerge(r.merge);
      out.push({ id: r.id, company: f.company, firstName: f.firstName });
    }
    if (data.length < PAGE) break;
  }
  return out;
}

/** Everything on a lead's record as one string, for checking an email's claims against. */
export function researchText(lead: Record<string, unknown>): string {
  const keys = ["business_name", "contact_name", "contact_title", "city", "state", "website", "domain", "segment", "score_reason", "outreach_hook", "why_lead", "fit_segment", "notes", "phone"];
  const parts = keys.map((k) => (typeof lead[k] === "string" ? (lead[k] as string) : ""));
  for (const k of ["signals", "score_breakdown", "qualification"]) if (lead[k]) parts.push(JSON.stringify(lead[k]));
  return parts.filter(Boolean).join("\n");
}

/** Research text for each lead id (leads that can't be read are simply absent). */
export async function getResearch(admin: Client, leadIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const ids = [...new Set(leadIds)];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const { data, error } = await (admin as unknown as SupabaseClient).from("leads").select("*").in("id", ids.slice(i, i + IN_CHUNK));
    if (error) break;
    for (const lead of (data ?? []) as Record<string, unknown>[]) if (typeof lead.id === "string") out.set(lead.id, researchText(lead));
  }
  return out;
}
