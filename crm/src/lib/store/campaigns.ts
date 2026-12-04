import type { FollowUpStep } from "@/components/compose/types";
// Mass email campaigns: one message sent to each recipient individually, paced, with an optional
// automatic follow-up to anyone who hasn't replied. The sending itself happens in
// src/app/api/automation/send-campaigns (called every minute by the worker).
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStoreClient, type StoreClient } from "./db";
import type { Database, Json } from "@/lib/supabase/types";
import type { EmailAttachment } from "@/lib/email/send";
import type { AudienceLead } from "@/components/compose/audience";
import { getLeads } from "./leads";
import { reminderDate } from "@/lib/leads/followUp";
import { matchesView, LEAD_VIEWS } from "./types";
import { renderRecipient } from "@/lib/email/merge";
import { followUpCount, heldDraftName, type CampaignSettings } from "@/lib/campaigns/review";
import { startOfTeamDay } from "@/lib/email/teamDay";
import { findOptOut } from "@/lib/email/optOut";
import { campaignBounceCounts, IN_CHUNK } from "./sendGuards";
import { toFollowUpSteps } from "@/lib/campaigns/followUps";
import { copyLeaveOutList, inheritedLimits } from "@/lib/campaigns/carryOver";
import { guessEntry, type SuppressionKind } from "@/lib/suppression/entries";

export type CampaignStatus = "draft" | "scheduled" | "sending" | "paused" | "sent" | "cancelled";
export type RecipientStatus = "pending" | "sent" | "failed" | "skipped" | "cancelled";

export interface CampaignCounts {
  total: number;
  sent: number;
  pending: number;
  failed: number;
  skipped: number;
  cancelled: number;
  replied: number;
  followUpsSent: number;
}

export interface CampaignSummary {
  id: string;
  name: string;
  subject: string;
  status: CampaignStatus;
  accountId: string | null;
  fromAddress: string | null;
  scheduledAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  createdBy: string | null;
  perMinute: number;
  dailyLimit: number;
  followUpAfterDays: number | null;
  /** Max's follow-up reminder for each lead emailed: days out, or null for none. */
  followUpReminderDays: number | null;
  /** Why the sender paused it (the mail server's words); null when a person paused it. */
  pauseReason: string | null;
  counts: CampaignCounts;
}

export interface CampaignRecipient {
  id: string;
  email: string;
  leadId: string | null;
  merge: Record<string, string>;
  subjectOverride: string | null;
  bodyOverride: string | null;
  status: RecipientStatus;
  skipReason: string | null;
  error: string | null;
  step: number;
  sentAt: string | null;
  repliedAt: string | null;
  followUpSentAt: string | null;
  /** Approved on the review page (or by the AI connection); an edit to the words clears it. */
  approvedAt: string | null;
  approvedBy: string | null;
  /** "Rewrite this one": set until the Outreach Writer has rewritten it. */
  redraftRequestedAt: string | null;
  redraftNote: string | null;
}

export interface CampaignDetail extends CampaignSummary {
  bodyText: string;
  /** Signed with the sending address's signature (email_campaigns.include_signature). */
  includeSignature: boolean;
  attachments: EmailAttachment[];
  skipContactedDays: number;
  followUpSubject: string | null;
  followUpBody: string | null;
  /** Follow-ups after the first, in order; days count from the one before. */
  followUpMore: FollowUpStep[];
  recipients: CampaignRecipient[];
}

interface CampaignRow {
  id: string;
  name: string;
  subject: string;
  body_text: string;
  status: string;
  account_id: string | null;
  attachments: Json;
  scheduled_at: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
  created_by: string | null;
  per_minute: number;
  daily_limit: number | null;
  skip_contacted_days: number;
  follow_up_after_days: number | null;
  follow_up_reminder_days?: number | null;
  follow_up_subject: string | null;
  follow_up_body: string | null;
  more_follow_ups?: Json;
  include_signature: boolean;
  pause_reason?: string | null;
  email_accounts?: { address: string } | null;
}

interface RecipientRow {
  id: string;
  campaign_id: string;
  email: string;
  lead_id: string | null;
  merge: Json;
  subject_override: string | null;
  body_override: string | null;
  status: string;
  skip_reason: string | null;
  error: string | null;
  step: number;
  sent_at: string | null;
  replied_at: string | null;
  follow_up_sent_at: string | null;
  approved_at?: string | null;
  approved_by?: string | null;
  redraft_requested_at?: string | null;
  redraft_note?: string | null;
}

const PAGE = 1000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** jsonb merge values arrive untyped; keep strings only. */
export function toMerge(value: Json): Record<string, string> {
  if (!isRecord(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) if (typeof v === "string") out[k] = v;
  return out;
}

export function toAttachments(value: Json): EmailAttachment[] {
  if (!Array.isArray(value)) return [];
  return (value as unknown[]).filter(isRecord).flatMap((a) =>
    typeof a.name === "string" && typeof a.path === "string"
      ? [{ name: a.name, path: a.path, size: typeof a.size === "number" ? a.size : 0, type: typeof a.type === "string" ? a.type : "" }]
      : []
  );
}

function emptyCounts(): CampaignCounts {
  return { total: 0, sent: 0, pending: 0, failed: 0, skipped: 0, cancelled: 0, replied: 0, followUpsSent: 0 };
}

export function countRecipients(rows: Pick<CampaignRecipient, "status" | "repliedAt" | "followUpSentAt">[]): CampaignCounts {
  const c = emptyCounts();
  for (const r of rows) {
    c.total += 1;
    if (r.status in c) c[r.status as RecipientStatus] += 1;
    if (r.repliedAt) c.replied += 1;
    if (r.followUpSentAt) c.followUpsSent += 1;
  }
  return c;
}

function rowToRecipient(r: RecipientRow): CampaignRecipient {
  return {
    id: r.id,
    email: r.email,
    leadId: r.lead_id,
    merge: toMerge(r.merge),
    subjectOverride: r.subject_override,
    bodyOverride: r.body_override,
    status: r.status as RecipientStatus,
    skipReason: r.skip_reason,
    error: r.error,
    step: r.step,
    sentAt: r.sent_at,
    repliedAt: r.replied_at,
    followUpSentAt: r.follow_up_sent_at,
    approvedAt: r.approved_at ?? null,
    approvedBy: r.approved_by ?? null,
    redraftRequestedAt: r.redraft_requested_at ?? null,
    redraftNote: r.redraft_note ?? null,
  };
}

function rowToSummary(row: CampaignRow, counts: CampaignCounts): CampaignSummary {
  return {
    id: row.id,
    name: row.name,
    subject: row.subject,
    status: row.status as CampaignStatus,
    accountId: row.account_id,
    fromAddress: row.email_accounts?.address ?? null,
    scheduledAt: row.scheduled_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    createdAt: row.created_at,
    createdBy: row.created_by,
    perMinute: row.per_minute,
    dailyLimit: row.daily_limit ?? 20,
    followUpAfterDays: row.follow_up_after_days,
    followUpReminderDays: row.follow_up_reminder_days ?? null,
    pauseReason: row.pause_reason ?? null,
    counts,
  };
}

const CAMPAIGN_COLUMNS =
  "id, name, subject, body_text, status, account_id, attachments, scheduled_at, started_at, finished_at, created_at, created_by, per_minute, daily_limit, skip_contacted_days, follow_up_after_days, follow_up_reminder_days, follow_up_subject, follow_up_body, more_follow_ups, include_signature, pause_reason, email_accounts(address)";

/** Every campaign, newest first, with recipient counts. */
/** Campaigns waiting for someone to approve them. Nothing in a draft campaign sends until it is approved. */
export interface ApprovalCounts {
  /** First-email batches the Outreach Writer drafted (created_by "agent:..."). */
  batches: number;
  /** Campaigns a person drafted and never sent. */
  campaigns: number;
}

export async function getApprovalCounts(client?: StoreClient): Promise<ApprovalCounts> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase.from("email_campaigns").select("created_by").eq("status", "draft");
  if (error) throw error;
  const rows = (data ?? []) as { created_by: string | null }[];
  const batches = rows.filter((r) => (r.created_by ?? "").startsWith("agent:")).length;
  return { batches, campaigns: rows.length - batches };
}

export async function listCampaigns(client?: StoreClient): Promise<CampaignSummary[]> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase.from("email_campaigns").select(CAMPAIGN_COLUMNS).order("created_at", { ascending: false });
  if (error) throw error;
  const rows = data as unknown as CampaignRow[];
  if (rows.length === 0) return [];

  // Counts for all campaigns, read a page at a time (PostgREST caps a read at 1000 rows).
  const byCampaign = new Map<string, Pick<CampaignRecipient, "status" | "repliedAt" | "followUpSentAt">[]>();
  for (let from = 0; ; from += PAGE) {
    const { data: page, error: pageError } = await supabase
      .from("campaign_recipients")
      .select("campaign_id, status, replied_at, follow_up_sent_at")
      .order("id")
      .range(from, from + PAGE - 1);
    if (pageError) throw pageError;
    for (const r of page) {
      const list = byCampaign.get(r.campaign_id) ?? [];
      list.push({ status: r.status as RecipientStatus, repliedAt: r.replied_at, followUpSentAt: r.follow_up_sent_at });
      byCampaign.set(r.campaign_id, list);
    }
    if (page.length < PAGE) break;
  }
  return rows.map((row) => rowToSummary(row, countRecipients(byCampaign.get(row.id) ?? [])));
}

export async function getCampaign(id: string, client?: StoreClient): Promise<CampaignDetail | null> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase.from("email_campaigns").select(CAMPAIGN_COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const row = data as unknown as CampaignRow;
  const recipients: CampaignRecipient[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data: page, error: pageError } = await supabase
      .from("campaign_recipients")
      .select("*")
      .eq("campaign_id", id)
      .order("created_at")
      .order("id")
      .range(from, from + PAGE - 1);
    if (pageError) throw pageError;
    recipients.push(...(page as RecipientRow[]).map(rowToRecipient));
    if (page.length < PAGE) break;
  }
  return {
    ...rowToSummary(row, countRecipients(recipients)),
    bodyText: row.body_text,
    includeSignature: row.include_signature !== false,
    attachments: toAttachments(row.attachments),
    skipContactedDays: row.skip_contacted_days,
    followUpSubject: row.follow_up_subject,
    followUpBody: row.follow_up_body,
    followUpMore: toFollowUpSteps(row.more_follow_ups),
    recipients,
  };
}

export interface NewCampaign {
  name: string;
  accountId: string;
  subject: string;
  bodyText: string;
  attachments: EmailAttachment[];
  status: "draft" | "scheduled";
  scheduledAt: string | null;
  perMinute: number;
  dailyLimit: number;
  skipContactedDays: number;
  followUpAfterDays: number | null;
  followUpSubject: string | null;
  followUpBody: string | null;
  followUpMore: FollowUpStep[];
  includeSignature: boolean;
  /** Days until each emailed lead's follow-up reminder; null for none. */
  followUpReminderDays: number | null;
  createdBy: string;
}

export interface NewRecipient {
  email: string;
  leadId: string | null;
  merge: Record<string, string>;
  subjectOverride: string | null;
  bodyOverride: string | null;
  status: "pending" | "skipped";
  skipReason: string | null;
}

// email_campaigns.more_follow_ups as typed steps: one reading for the sender, the queue check and
// the pages (lib/campaigns/followUps.ts).
export { toFollowUpSteps };

/** The most ids in one in() filter: a longer list makes the request too long for the API (see sendGuards). */
const ID_CHUNK = IN_CHUNK;

function campaignInsert(c: NewCampaign) {
  return {
    name: c.name,
    account_id: c.accountId,
    subject: c.subject,
    body_text: c.bodyText,
    attachments: c.attachments as unknown as Json,
    status: c.status,
    scheduled_at: c.scheduledAt,
    per_minute: c.perMinute,
    daily_limit: c.dailyLimit,
    skip_contacted_days: c.skipContactedDays,
    follow_up_after_days: c.followUpAfterDays,
    follow_up_subject: c.followUpSubject,
    follow_up_body: c.followUpBody,
    more_follow_ups: c.followUpMore as unknown as Json,
    include_signature: c.includeSignature,
    follow_up_reminder_days: c.followUpReminderDays,
    created_by: c.createdBy,
  };
}

async function insertRecipients(supabase: StoreClient, campaignId: string, recipients: NewRecipient[]): Promise<void> {
  for (let i = 0; i < recipients.length; i += 500) {
    const { error } = await supabase.from("campaign_recipients").insert(
      recipients.slice(i, i + 500).map((r) => ({
        campaign_id: campaignId,
        email: r.email,
        lead_id: r.leadId,
        merge: r.merge,
        subject_override: r.subjectOverride,
        body_override: r.bodyOverride,
        status: r.status,
        skip_reason: r.skipReason,
      }))
    );
    if (error) throw error;
  }
}

/**
 * Creates a campaign and its recipients. It is written as a draft and only flipped to scheduled
 * once every recipient row is in, so the sender never sees a scheduled campaign with a partial
 * list. If the recipients fail to save, the campaign is removed.
 *
 * `leaveOutFrom`: the campaign this one was duplicated from. Its own leave-out list is copied onto
 * the new campaign before it can be scheduled, so people left out of the original are left out of
 * the copy too. If that copy fails, nothing is created.
 */
export async function createCampaign(c: NewCampaign, recipients: NewRecipient[], client?: StoreClient, leaveOutFrom: string | null = null): Promise<string> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase.from("email_campaigns").insert({ ...campaignInsert(c), status: "draft" }).select("id").single();
  if (error) throw error;
  try {
    if (leaveOutFrom) await copyLeaveOutList(supabase as unknown as SupabaseClient, leaveOutFrom, data.id);
    await insertRecipients(supabase, data.id, recipients);
    if (c.status !== "draft") await publish(supabase, data.id, c.status);
  } catch (err) {
    await supabase.from("email_campaigns").delete().eq("id", data.id);
    throw err;
  }
  return data.id;
}

async function publish(supabase: StoreClient, id: string, status: NewCampaign["status"]): Promise<void> {
  const { error } = await supabase.from("email_campaigns").update({ status, updated_at: new Date().toISOString() }).eq("id", id).eq("status", "draft");
  if (error) throw error;
}

/**
 * Rewrites a draft in place: its settings, and its recipient list from scratch. Drafts only. It
 * stays a draft until the new recipients are in; scheduling it is the last write.
 */
export async function replaceDraft(id: string, c: NewCampaign, recipients: NewRecipient[], client?: StoreClient): Promise<boolean> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase
    .from("email_campaigns")
    .update({ ...campaignInsert(c), status: "draft", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "draft")
    .select("id");
  if (error) throw error;
  if (!data.length) return false;
  // New rows go in before the old ones come out, so a failed write never leaves the draft empty
  // (an agent's pre-written emails would be lost). If the insert fails, the new rows are removed.
  const { data: old, error: oldError } = await supabase.from("campaign_recipients").select("id").eq("campaign_id", id);
  if (oldError) throw oldError;
  const oldIds = old.map((r) => r.id);
  try {
    await insertRecipients(supabase, id, recipients);
  } catch (err) {
    let cleanup = supabase.from("campaign_recipients").delete().eq("campaign_id", id);
    if (oldIds.length) cleanup = cleanup.not("id", "in", `(${oldIds.join(",")})`);
    await cleanup;
    throw err;
  }
  for (let i = 0; i < oldIds.length; i += ID_CHUNK) {
    const { error: delError } = await supabase.from("campaign_recipients").delete().in("id", oldIds.slice(i, i + ID_CHUNK));
    if (delError) throw delError;
  }
  if (c.status !== "draft") await publish(supabase, id, c.status);
  return true;
}

export type CampaignControl = "pause" | "resume" | "cancel" | "delete_draft";

/** Pause, resume, cancel, or throw away a draft. Returns an error sentence, or null when done. */
export async function controlCampaign(id: string, action: CampaignControl, client?: StoreClient): Promise<string | null> {
  const supabase = await getStoreClient(client);
  const { data: c, error } = await supabase.from("email_campaigns").select("status, started_at").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!c) return "That campaign no longer exists.";
  const now = new Date().toISOString();

  if (action === "delete_draft") {
    if (c.status !== "draft") return "Only drafts can be deleted. Cancel it instead.";
    const { error: delError } = await supabase.from("email_campaigns").delete().eq("id", id).eq("status", "draft");
    if (delError) throw delError;
    return null;
  }
  if (action === "pause") {
    if (c.status !== "scheduled" && c.status !== "sending") return "Only a campaign that is scheduled or sending can be paused.";
    const { error: upError } = await supabase.from("email_campaigns").update({ status: "paused", updated_at: now }).eq("id", id);
    if (upError) throw upError;
    return null;
  }
  if (action === "resume") {
    if (c.status !== "paused") return "That campaign isn't paused.";
    const { error: upError } = await supabase
      .from("email_campaigns")
      .update({ status: c.started_at ? "sending" : "scheduled", updated_at: now })
      .eq("id", id);
    if (upError) throw upError;
    // Clear why the sender paused it (column from migration 20261021000041; ignored until applied).
    await supabase
      .from("email_campaigns")
      .update({ pause_reason: null } as Database["public"]["Tables"]["email_campaigns"]["Update"])
      .eq("id", id);
    return null;
  }
  // Cancel: nothing more goes out, including follow-ups. What was sent stays sent.
  if (c.status === "sent" || c.status === "cancelled") {
    const { error: upError } = await supabase
      .from("email_campaigns")
      .update({ follow_up_after_days: null, updated_at: now })
      .eq("id", id);
    if (upError) throw upError;
    return c.status === "cancelled" ? "That campaign was already cancelled." : null;
  }
  const { error: upError } = await supabase
    .from("email_campaigns")
    .update({ status: "cancelled", finished_at: now, updated_at: now })
    .eq("id", id);
  if (upError) throw upError;
  const { error: rError } = await supabase
    .from("campaign_recipients")
    .update({ status: "cancelled" })
    .eq("campaign_id", id)
    .eq("status", "pending");
  if (rError) throw rError;
  return null;
}

/**
 * The review page's edits to a draft (Max and Eris, 2026-11-16: read, edit and send a batch on one
 * screen). Every write is scoped to a campaign that is still a draft, so nothing here can touch a
 * campaign once it is sending. Each returns an error sentence, or null when done.
 */
async function isDraft(supabase: StoreClient, id: string): Promise<boolean> {
  const { data, error } = await supabase.from("email_campaigns").select("status").eq("id", id).maybeSingle();
  if (error) throw error;
  return data?.status === "draft";
}

const NOT_A_DRAFT = "This one was already sent or deleted. Reload the page.";

/** One email's words as saved, and whether it is still approved (an edit clears approval in the database). */
export interface SavedDraftEmail {
  subjectOverride: string | null;
  bodyOverride: string | null;
  approvedAt: string | null;
}

/**
 * Saves one person's email on a draft: its own subject and body, in one write, so moving on to the
 * next email (or a second save landing late) never loses or mixes words. Refused while the Outreach
 * Writer is rewriting it. Returns the saved words, or an error sentence.
 */
export async function updateDraftRecipient(
  campaignId: string,
  recipientId: string,
  edit: { subject: string; body: string },
  client?: StoreClient
): Promise<SavedDraftEmail | string> {
  const supabase = await getStoreClient(client);
  if (!(await isDraft(supabase, campaignId))) return NOT_A_DRAFT;
  const { data, error } = await supabase
    .from("campaign_recipients")
    .update({ subject_override: edit.subject, body_override: edit.body })
    .eq("id", recipientId)
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .is("sent_at", null)
    .is("redraft_requested_at", null)
    .select("subject_override, body_override, approved_at");
  if (error) throw error;
  if (data.length) return { subjectOverride: data[0].subject_override, bodyOverride: data[0].body_override, approvedAt: data[0].approved_at };
  return (await whyNotEditable(supabase, campaignId, recipientId)) ?? "That person is no longer on this list.";
}

/** Why a pending row on a draft refused a write: being rewritten, or (for the AI connection) not allowed. */
async function whyNotEditable(supabase: StoreClient, campaignId: string, recipientId: string): Promise<string | null> {
  const { data } = await supabase
    .from("campaign_recipients")
    .select("status, sent_at, redraft_requested_at")
    .eq("id", recipientId)
    .eq("campaign_id", campaignId)
    .maybeSingle();
  if (!data || data.status !== "pending" || data.sent_at) return null;
  if (data.redraft_requested_at) return "This email is being rewritten. It can be edited again once the new version is in.";
  return "The CRM didn't allow this change. Nothing was saved.";
}

export async function removeDraftRecipient(campaignId: string, recipientId: string, client?: StoreClient): Promise<string | null> {
  const result = await takeOffDraft(campaignId, recipientId, client);
  return typeof result === "string" ? result : null;
}

/** Takes one person off a draft. Returns their lead (to close it as not a fit), or an error sentence. */
export async function takeOffDraft(campaignId: string, recipientId: string, client?: StoreClient): Promise<{ leadId: string | null } | string> {
  const supabase = await getStoreClient(client);
  if (!(await isDraft(supabase, campaignId))) return NOT_A_DRAFT;
  const { data, error } = await supabase
    .from("campaign_recipients")
    .delete()
    .eq("id", recipientId)
    .eq("campaign_id", campaignId)
    .eq("status", "pending")
    .is("sent_at", null)
    .select("id, lead_id");
  if (error) throw error;
  return data.length ? { leadId: data[0].lead_id } : "That person is no longer on this list.";
}

/** What a person saw when approving: approval only sticks if the saved words are still these. */
export interface ApprovalItem {
  id: string;
  /** The words as shown (rendered). Leave out to approve whatever is saved now. */
  shown?: { subject: string; body: string };
}

export interface ApprovalResult {
  /** Emails now in the asked-for state. */
  done: string[];
  /** Emails left as they were, with why. */
  refused: { id: string; reason: string }[];
}

/**
 * Approves or unapproves emails on a draft, each on its own. An approval sticks only where the saved
 * words are still the ones read (and, from the review page, the ones on screen), so an edit landing
 * in between is never approved unseen. Emails being rewritten can't be approved.
 */
export async function setDraftApproval(
  campaignId: string,
  items: ApprovalItem[],
  approve: boolean,
  by: string,
  client?: StoreClient
): Promise<ApprovalResult | string> {
  const supabase = await getStoreClient(client);
  const { data: c, error: cError } = await supabase.from("email_campaigns").select("status, subject, body_text").eq("id", campaignId).maybeSingle();
  if (cError) throw cError;
  if (!c || c.status !== "draft") return NOT_A_DRAFT;
  const ids = [...new Set(items.map((i) => i.id))];
  const out: ApprovalResult = { done: [], refused: [] };
  if (!ids.length) return out;
  const { data: rows, error } = await supabase
    .from("campaign_recipients")
    .select("id, merge, subject_override, body_override, status, sent_at, approved_at, redraft_requested_at")
    .eq("campaign_id", campaignId)
    .in("id", ids);
  if (error) throw error;
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const item of items) {
    const r = byId.get(item.id);
    if (!r || r.status !== "pending" || r.sent_at) {
      out.refused.push({ id: item.id, reason: "No longer on this list." });
      continue;
    }
    if (approve && r.redraft_requested_at) {
      out.refused.push({ id: item.id, reason: "Being rewritten." });
      continue;
    }
    if (approve && item.shown) {
      const now = renderRecipient({ subjectOverride: r.subject_override, bodyOverride: r.body_override, merge: toMerge(r.merge) }, c.subject, c.body_text);
      if (now.subject !== item.shown.subject || now.body !== item.shown.body) {
        out.refused.push({ id: item.id, reason: "Changed since you read it. Read it again, then approve." });
        continue;
      }
    }
    if (Boolean(r.approved_at) === approve) {
      out.done.push(item.id);
      continue;
    }
    const stamp = new Date().toISOString();
    let q = supabase
      .from("campaign_recipients")
      .update(approve ? { approved_at: stamp, approved_by: by } : { approved_at: null, approved_by: null })
      .eq("id", item.id)
      .eq("campaign_id", campaignId)
      .eq("status", "pending")
      .is("sent_at", null);
    if (approve) q = q.is("redraft_requested_at", null);
    const { data: updated, error: upError } = await q.select("subject_override, body_override");
    if (upError) throw upError;
    if (!updated.length) {
      out.refused.push({ id: item.id, reason: (await whyNotEditable(supabase, campaignId, item.id)) ?? "No longer on this list." });
      continue;
    }
    // An edit that landed between the read and this approval: take the approval back, never approve
    // unread words. Compared after the write, not in its filter: a long body doesn't fit in a request URL.
    if (approve && (updated[0].subject_override !== r.subject_override || updated[0].body_override !== r.body_override)) {
      await supabase.from("campaign_recipients").update({ approved_at: null, approved_by: null }).eq("id", item.id).eq("approved_at", stamp);
      out.refused.push({ id: item.id, reason: "Changed since you read it. Read it again, then approve." });
      continue;
    }
    out.done.push(item.id);
  }
  return out;
}

/**
 * "Rewrite these": the Outreach Writer rewrites each one on its next pass and clears the flag. Its
 * own batches only (it reads no other campaign). Approval goes too, so the new words get read.
 */
export async function requestRedraft(campaignId: string, ids: string[], note: string, client?: StoreClient): Promise<{ requested: string[] } | string> {
  const supabase = await getStoreClient(client);
  const { data: c, error: cError } = await supabase.from("email_campaigns").select("status, created_by").eq("id", campaignId).maybeSingle();
  if (cError) throw cError;
  if (!c || c.status !== "draft") return NOT_A_DRAFT;
  if (!(c.created_by ?? "").startsWith("agent:")) return "Only emails the Outreach Writer wrote can be sent back for a rewrite. Edit these by hand.";
  const unique = [...new Set(ids)];
  if (!unique.length) return { requested: [] };
  const { data, error } = await supabase
    .from("campaign_recipients")
    .update({ redraft_requested_at: new Date().toISOString(), redraft_note: note || null, approved_at: null, approved_by: null })
    .eq("campaign_id", campaignId)
    .in("id", unique)
    .eq("status", "pending")
    .is("sent_at", null)
    .is("redraft_requested_at", null)
    .select("id");
  if (error) throw error;
  return { requested: data.map((r) => r.id) };
}

/** Some (or all) emails on a campaign as they stand now, with the campaign's shared words to render them. */
export async function getDraftEmails(
  campaignId: string,
  ids: string[] | null,
  client?: StoreClient
): Promise<{ status: string; createdBy: string | null; subject: string; body: string; recipients: CampaignRecipient[] } | null> {
  const supabase = await getStoreClient(client);
  const { data: c, error: cError } = await supabase.from("email_campaigns").select("status, created_by, subject, body_text").eq("id", campaignId).maybeSingle();
  if (cError) throw cError;
  if (!c) return null;
  const recipients: CampaignRecipient[] = [];
  for (let from = 0; ; from += PAGE) {
    let q = supabase.from("campaign_recipients").select("*").eq("campaign_id", campaignId);
    if (ids) q = q.in("id", ids.slice(0, 200));
    const { data, error } = await q.order("created_at").order("id").range(from, from + PAGE - 1);
    if (error) throw error;
    recipients.push(...(data as RecipientRow[]).map(rowToRecipient));
    if (data.length < PAGE) break;
  }
  return { status: c.status, createdBy: c.created_by, subject: c.subject, body: c.body_text, recipients };
}

/**
 * send_block_reason (the database's one answer to "may we email this person", through findOptOut,
 * which keeps the older checks in the demo) for each person: recipient id -> the reason, for those
 * who must not be emailed. `cold` for a first email. Throws when it can't check, so a caller never
 * sends on a failed check.
 */
export async function blockReasons(
  people: { id: string; email: string; leadId: string | null }[],
  cold: boolean,
  client?: StoreClient,
  campaignId: string | null = null
): Promise<Map<string, string>> {
  const supabase = await getStoreClient(client);
  const out = new Map<string, string>();
  for (let i = 0; i < people.length; i += 10) {
    const batch = people.slice(i, i + 10);
    const answers = await Promise.all(batch.map((p) => findOptOut(supabase, [p.email], p.leadId, { cold, campaignId })));
    for (const [j, hit] of answers.entries()) if (hit) out.set(batch[j].id, hit.reason);
  }
  return out;
}

/** agent_draft_feedback is the worker's table and not in the generated types; this is its one write here. */
function feedbackTable(client: StoreClient) {
  return (client as unknown as SupabaseClient).from("agent_draft_feedback");
}

async function markSkipped(supabase: StoreClient, campaignId: string, skips: { id: string; reason: string }[]): Promise<void> {
  for (const s of skips) {
    const { error } = await supabase
      .from("campaign_recipients")
      .update({ status: "skipped", skip_reason: s.reason.slice(0, 500) })
      .eq("id", s.id)
      .eq("campaign_id", campaignId)
      .eq("status", "pending");
    if (error) throw error;
  }
}

/**
 * Sends a draft as it stands: people who can't be emailed any more are marked skipped with the
 * reason, the pace is saved, and the campaign goes to scheduled for the sender's next pass.
 */
export async function sendDraft(
  campaignId: string,
  dailyLimit: number,
  reminderDays: number | null,
  includeSignature: boolean,
  skips: { id: string; reason: string }[],
  client?: StoreClient
): Promise<string | null> {
  const supabase = await getStoreClient(client);
  if (!(await isDraft(supabase, campaignId))) return NOT_A_DRAFT;
  await markSkipped(supabase, campaignId, skips);
  const { data, error } = await supabase
    .from("email_campaigns")
    .update({ status: "scheduled", scheduled_at: null, daily_limit: dailyLimit, follow_up_reminder_days: reminderDays, include_signature: includeSignature, updated_at: new Date().toISOString() })
    .eq("id", campaignId)
    .eq("status", "draft")
    .select("id");
  if (error) throw error;
  return data.length ? null : NOT_A_DRAFT;
}

/**
 * Sends only the approved emails of a draft and keeps the rest as a draft (Max, 2026-12-03: "Send
 * All" queues the approved emails; the others stay for later).
 *
 * The approved rows MOVE to a new campaign with the draft's settings, scheduled once they are all
 * in; the draft keeps everyone else, renamed "... · not yet approved". This direction matters: the
 * draft keeps its id, so the Outreach Writer still finds its rewrite requests on it, and whatever
 * step fails, every email is still on a draft or on a paused campaign of approved emails only, so
 * nothing unapproved can go out. Rows move whole (same ids, words, approvals). The Outreach
 * Writer's feedback rows (agent_draft_feedback, matched on campaign + lead; service role only) move
 * with them, so it still learns from what was sent and never reads a moved person as "taken off".
 * Returns the new campaign's id, or an error sentence.
 */
export async function sendApprovedPart(
  campaignId: string,
  approvedIds: string[],
  dailyLimit: number,
  reminderDays: number | null,
  includeSignature: boolean,
  skips: { id: string; reason: string }[],
  feedbackClient: StoreClient | null,
  client?: StoreClient
): Promise<{ id: string } | string> {
  const supabase = await getStoreClient(client);
  const { data: src, error } = await supabase.from("email_campaigns").select("*").eq("id", campaignId).maybeSingle();
  if (error) throw error;
  if (!src || src.status !== "draft") return NOT_A_DRAFT;
  const now = () => new Date().toISOString();

  // Touch the draft first: the writer's feedback sync leaves a recently changed campaign undecided.
  const { error: nameError } = await supabase
    .from("email_campaigns")
    .update({ name: heldDraftName(src.name), updated_at: now() })
    .eq("id", campaignId)
    .eq("status", "draft");
  if (nameError) throw nameError;

  const { data: created, error: insError } = await supabase
    .from("email_campaigns")
    .insert({
      name: src.name,
      account_id: src.account_id,
      subject: src.subject,
      body_text: src.body_text,
      attachments: src.attachments,
      status: "paused",
      per_minute: src.per_minute,
      daily_limit: dailyLimit,
      skip_contacted_days: src.skip_contacted_days,
      follow_up_after_days: src.follow_up_after_days,
      follow_up_subject: src.follow_up_subject,
      follow_up_body: src.follow_up_body,
      more_follow_ups: src.more_follow_ups,
      include_signature: includeSignature,
      follow_up_reminder_days: reminderDays,
      created_by: src.created_by,
      // The draft's own limits go with the emails it sends: its maximum number of people (without
      // it a cap of 10 sent all 20 approved), the AI's instructions, the bounces already seen.
      ...(inheritedLimits(src as unknown as Record<string, unknown>) as Record<string, never>),
    })
    .select("id")
    .single();
  if (insError) {
    await supabase.from("email_campaigns").update({ name: src.name }).eq("id", campaignId).eq("status", "draft");
    throw insError;
  }
  const newId = created.id;
  const moving = [...new Set([...approvedIds, ...skips.map((s) => s.id)])];
  try {
    // The draft's leave-out list, copied before any email moves (the draft keeps its own for the
    // emails still on it). If it can't be copied nothing moves and nothing is scheduled.
    await copyLeaveOutList(supabase as unknown as SupabaseClient, campaignId, newId);
    for (let i = 0; i < moving.length; i += ID_CHUNK) {
      const { error: mvError } = await supabase
        .from("campaign_recipients")
        .update({ campaign_id: newId })
        .eq("campaign_id", campaignId)
        .in("id", moving.slice(i, i + ID_CHUNK))
        .eq("status", "pending")
        .is("sent_at", null);
      if (mvError) throw mvError;
    }
    await markSkipped(supabase, newId, skips);
    // Only approved, unsent rows may be on a campaign about to be scheduled.
    const { data: onNew, error: readError } = await supabase.from("campaign_recipients").select("id, lead_id, status, approved_at").eq("campaign_id", newId);
    if (readError) throw readError;
    const sendable = onNew.filter((r) => r.status === "pending");
    if (sendable.some((r) => !r.approved_at)) throw new Error("an unapproved email reached the new campaign");
    if (!sendable.length) throw new Error("no approved email moved");
    if (feedbackClient) {
      const leadIds = [...new Set(onNew.flatMap((r) => (r.lead_id ? [r.lead_id] : [])))];
      for (let i = 0; i < leadIds.length; i += ID_CHUNK) {
        const { error: fbError } = await feedbackTable(feedbackClient)
          .update({ campaign_id: newId })
          .eq("campaign_id", campaignId)
          .in("lead_id", leadIds.slice(i, i + ID_CHUNK));
        // Best effort: without it the writer only loses these as examples (they were emailed, so it never drafts them again).
        if (fbError) console.error("sendApprovedPart: feedback rows not moved", campaignId, fbError.code ?? fbError.message);
      }
    }
  } catch (err) {
    // Everyone back on the draft, the new campaign gone; nothing was scheduled. Every row on the new
    // campaign came from this draft, so they go back by campaign, not by a list of ids that could be
    // too long for one request.
    await supabase.from("campaign_recipients").update({ campaign_id: campaignId, status: "pending", skip_reason: null }).eq("campaign_id", newId);
    const { count, error: leftError } = await supabase.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", newId);
    // Its copied leave-out list goes with it. If emails could not be moved back, the campaign stays
    // (paused, never scheduled) and keeps the list.
    if (!leftError && !count) {
      await (supabase as unknown as SupabaseClient).from("campaign_suppressions").delete().eq("campaign_id", newId);
      await supabase.from("email_campaigns").delete().eq("id", newId).eq("status", "paused");
    }
    await supabase.from("email_campaigns").update({ name: src.name }).eq("id", campaignId).eq("status", "draft");
    if (feedbackClient) await feedbackTable(feedbackClient).update({ campaign_id: campaignId }).eq("campaign_id", newId);
    throw err;
  }
  const { data: live, error: pubError } = await supabase
    .from("email_campaigns")
    .update({ status: "scheduled", scheduled_at: null, updated_at: now() })
    .eq("id", newId)
    .eq("status", "paused")
    .select("id");
  if (pubError) throw pubError;
  if (!live.length) return "The approved emails are saved in a paused campaign. Open Campaigns and resume it.";
  return { id: newId };
}

/**
 * Change a campaign's follow-up reminder after it was sent. The new choice applies to emails it
 * still has to send (the database reads it per email) and re-dates the leads it already emailed
 * who are still waiting on that first email: nobody replied, nothing else was sent to them since,
 * and no follow-up has been written. Returns how many leads moved, or why it couldn't.
 */
export async function changeCampaignReminder(campaignId: string, days: number | null, client?: StoreClient): Promise<{ moved: number } | string> {
  const supabase = await getStoreClient(client);
  const { data: c, error } = await supabase.from("email_campaigns").select("status").eq("id", campaignId).maybeSingle();
  if (error) throw error;
  if (!c) return "That campaign doesn't exist.";
  if (c.status === "draft") return "Pick the reminder when you send it.";
  if (c.status === "cancelled") return "That campaign was cancelled.";
  const { error: upError } = await supabase
    .from("email_campaigns")
    .update({ follow_up_reminder_days: days, updated_at: new Date().toISOString() })
    .eq("id", campaignId);
  if (upError) throw upError;

  const sentAt = new Map<string, string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error: rError } = await supabase
      .from("campaign_recipients")
      .select("id, lead_id, sent_at")
      .eq("campaign_id", campaignId)
      .eq("status", "sent")
      .not("lead_id", "is", null)
      .not("sent_at", "is", null)
      .order("id")
      .range(from, from + PAGE - 1);
    if (rError) throw rError;
    for (const r of data) sentAt.set(r.lead_id!, r.sent_at!);
    if (data.length < PAGE) break;
  }

  // Leads grouped by the date they move to (null clears it), so each date is one update.
  const byDate = new Map<string | null, string[]>();
  const ids = [...sentAt.keys()];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const { data, error: lError } = await supabase
      .from("leads")
      .select("id, awaiting, status, follow_up_count, last_contacted_at")
      .in("id", ids.slice(i, i + ID_CHUNK));
    if (lError) throw lError;
    for (const lead of data) {
      const sent = sentAt.get(lead.id)!;
      const stillTheirLastEmail = lead.last_contacted_at !== null && Date.parse(lead.last_contacted_at) - Date.parse(sent) < 5 * 60_000;
      if (lead.awaiting !== "them" || lead.status !== "contacted" || lead.follow_up_count !== 0 || !stillTheirLastEmail) continue;
      const date = days === null ? null : reminderDate(sent, days);
      byDate.set(date, [...(byDate.get(date) ?? []), lead.id]);
    }
  }
  let moved = 0;
  for (const [date, leadIds] of byDate) {
    const { error: mError } = await supabase
      .from("leads")
      .update({ follow_up_on: date, follow_up_soft: false, next_action: date === null ? "" : "Follow up if no reply" })
      .in("id", leadIds);
    if (mError) throw mError;
    moved += leadIds.length;
  }
  return { moved };
}

// --- changing a campaign that isn't sending (Max, 2026-12-03: "while paused we should be able to change anything") ---

const EDITABLE_STATUSES = ["draft", "scheduled", "paused"];
export const PAUSE_FIRST = "It's sending right now. Pause it first, then change it.";

/**
 * Saves a campaign's settings while it is a draft, scheduled or paused; never while it is sending
 * (the status is checked in the same write). The new words and pace apply to everything still to
 * go out, follow-ups included. On a draft, emails that use the shared words lose their approval
 * when those words change. Returns an error sentence, or null when saved.
 */
export async function updateCampaignSettings(id: string, s: CampaignSettings, client?: StoreClient): Promise<string | null> {
  const supabase = await getStoreClient(client);
  const { data: c, error } = await supabase.from("email_campaigns").select("status, subject, body_text").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!c) return "That campaign no longer exists.";
  if (c.status === "sending") return PAUSE_FIRST;
  if (!EDITABLE_STATUSES.includes(c.status)) return "This campaign has finished or was cancelled, so it can't be changed. Duplicate it instead.";
  const { data, error: upError } = await supabase
    .from("email_campaigns")
    .update({
      account_id: s.accountId,
      daily_limit: s.dailyLimit,
      per_minute: s.perMinute,
      include_signature: s.includeSignature,
      subject: s.subject,
      body_text: s.body,
      follow_up_after_days: s.followUp?.days ?? null,
      follow_up_subject: s.followUp ? s.followUp.subject || null : null,
      follow_up_body: s.followUp?.body ?? null,
      more_follow_ups: (s.followUp?.more ?? []) as unknown as Json,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .in("status", EDITABLE_STATUSES)
    .select("status");
  if (upError) throw upError;
  if (!data.length) return PAUSE_FIRST;
  // The cap on people and the AI's instructions (columns from migration 20261205000012), in their
  // own write so the settings above are saved even on a database the migration hasn't reached.
  if (s.maxLeads !== undefined || s.agentNote !== undefined) {
    const extras: Record<string, unknown> = {};
    if (s.maxLeads !== undefined) extras.max_leads = s.maxLeads;
    if (s.agentNote !== undefined) extras.agent_note = s.agentNote || null;
    const { error: exError } = await (supabase as unknown as SupabaseClient).from("email_campaigns").update(extras).eq("id", id).in("status", EDITABLE_STATUSES);
    if (exError) return "The other changes are saved, but the maximum number of people and the instructions could not be. Try again in a moment.";
  }

  const subjectChanged = s.subject !== c.subject;
  const bodyChanged = s.body !== c.body_text;
  if (data[0].status === "draft" && (subjectChanged || bodyChanged)) {
    const uses = [subjectChanged && "subject_override.is.null", bodyChanged && "body_override.is.null"].filter(Boolean).join(",");
    const { error: apError } = await supabase
      .from("campaign_recipients")
      .update({ approved_at: null, approved_by: null })
      .eq("campaign_id", id)
      .eq("status", "pending")
      .not("approved_at", "is", null)
      .or(uses);
    if (apError) throw apError;
  }
  return null;
}

export interface RecheckResult {
  /** Queued first emails taken off, with why. */
  taken: { email: string; reason: string }[];
  /** People already emailed whose remaining follow-ups were stopped, with why. */
  followUpsStopped: { email: string; reason: string }[];
}

/**
 * Before a paused campaign resumes: every queued first email is checked again as a cold email
 * (suppression list, existing relationships, already in a conversation...) and every person still
 * due a follow-up as a conversation. Whoever is blocked now is taken off with the reason, the same
 * way the sender records it. Throws if the check can't run, so a resume never skips it.
 */
export async function recheckQueued(id: string, client?: StoreClient): Promise<RecheckResult> {
  const supabase = await getStoreClient(client);
  const { data: c, error } = await supabase.from("email_campaigns").select("follow_up_after_days, follow_up_body, more_follow_ups").eq("id", id).maybeSingle();
  if (error) throw error;
  const out: RecheckResult = { taken: [], followUpsStopped: [] };
  if (!c) return out;
  const rows: { id: string; email: string; lead_id: string | null; status: string; sent_at: string | null; replied_at: string | null; step: number }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error: rError } = await supabase
      .from("campaign_recipients")
      .select("id, email, lead_id, status, sent_at, replied_at, step")
      .eq("campaign_id", id)
      .in("status", ["pending", "sent"])
      .order("id")
      .range(from, from + PAGE - 1);
    if (rError) throw rError;
    rows.push(...data);
    if (data.length < PAGE) break;
  }

  const queued = rows.filter((r) => r.status === "pending" && !r.sent_at);
  const blockedFirst = await blockReasons(queued.map((r) => ({ id: r.id, email: r.email, leadId: r.lead_id })), true, supabase, id);
  const firstSkips = queued.flatMap((r) => (blockedFirst.has(r.id) ? [{ id: r.id, reason: blockedFirst.get(r.id)! }] : []));
  await markSkipped(supabase, id, firstSkips);
  out.taken = queued.filter((r) => blockedFirst.has(r.id)).map((r) => ({ email: r.email, reason: blockedFirst.get(r.id)! }));

  const steps = followUpCount({ followUpAfterDays: c.follow_up_after_days, followUpBody: c.follow_up_body, moreCount: toFollowUpSteps(c.more_follow_ups).length });
  const waiting = rows.filter((r) => r.status === "sent" && !r.replied_at && r.step <= steps);
  const blockedLater = await blockReasons(waiting.map((r) => ({ id: r.id, email: r.email, leadId: r.lead_id })), false, supabase, id);
  for (const r of waiting) {
    const reason = blockedLater.get(r.id);
    if (!reason) continue;
    // As the sender ends a sequence: past the last step, with why.
    const { data, error: upError } = await supabase
      .from("campaign_recipients")
      .update({ step: steps + 1, skip_reason: `Follow-up skipped: ${reason}`.slice(0, 500) })
      .eq("id", r.id)
      .eq("step", r.step)
      .select("id");
    if (upError) throw upError;
    if (data.length) out.followUpsStopped.push({ email: r.email, reason });
  }
  return out;
}

/**
 * Resume a paused campaign: re-check everyone still waiting (recheckQueued) while it is still
 * paused, then let it go. Returns what the check took off, or an error sentence.
 */
export async function resumeCampaign(id: string, client?: StoreClient): Promise<RecheckResult | string> {
  const supabase = await getStoreClient(client);
  const { data: c, error } = await supabase.from("email_campaigns").select("status").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!c) return "That campaign no longer exists.";
  if (c.status !== "paused") return "That campaign isn't paused.";
  const checked = await recheckQueued(id, supabase);
  // The bounces a person has now seen: the sender's bounce-rate pause only fires again on new ones.
  // Best effort (the column is from migration 20261205000012); without it the sender pauses again.
  try {
    const { bounced } = await campaignBounceCounts(supabase, id);
    await (supabase as unknown as SupabaseClient).from("email_campaigns").update({ bounces_acknowledged: bounced }).eq("id", id).eq("status", "paused");
  } catch {
    // Resuming still goes ahead.
  }
  const failed = await controlCampaign(id, "resume", supabase);
  return failed ?? checked;
}

// --- per-campaign extras: cap on people, the AI's instructions, the campaign's own leave-out list ---

export interface CampaignExtras {
  /** The most people this campaign emails; null for no cap. */
  maxLeads: number | null;
  /** Instructions and the offer, for a batch the AI wrote. */
  agentNote: string;
  /** False on a database the migration hasn't reached: the page hides these controls. */
  available: boolean;
}

/** max_leads and agent_note. Never throws: these are extras, the campaign page works without them. */
export async function getCampaignExtras(id: string, client?: StoreClient): Promise<CampaignExtras> {
  const none: CampaignExtras = { maxLeads: null, agentNote: "", available: false };
  try {
    const supabase = await getStoreClient(client);
    const { data, error } = await (supabase as unknown as SupabaseClient).from("email_campaigns").select("*").eq("id", id).maybeSingle();
    if (error || !data || !("max_leads" in data)) return none;
    return { maxLeads: typeof data.max_leads === "number" ? data.max_leads : null, agentNote: typeof data.agent_note === "string" ? data.agent_note : "", available: true };
  } catch {
    return none;
  }
}

export interface CampaignSuppression {
  id: string;
  kind: SuppressionKind;
  /** What was typed. */
  label: string;
}

function suppressionTable(client: StoreClient) {
  return (client as unknown as SupabaseClient).from("campaign_suppressions");
}

/** This campaign's own leave-out list; null when the table isn't there yet. */
export async function getCampaignSuppressions(campaignId: string, client?: StoreClient): Promise<CampaignSuppression[] | null> {
  try {
    const supabase = await getStoreClient(client);
    const { data, error } = await suppressionTable(supabase).select("id, kind, label, value").eq("campaign_id", campaignId).order("created_at");
    if (error) return null;
    return (data as { id: string; kind: SuppressionKind; label: string; value: string }[]).map((r) => ({ id: r.id, kind: r.kind, label: r.label || r.value }));
  } catch {
    return null;
  }
}

/**
 * Adds addresses, domains or company names to one campaign's leave-out list, while it is a draft,
 * scheduled or paused. Entries are read the way the team-wide list reads them. Returns how many were
 * added and which lines couldn't be read, or an error sentence.
 */
export async function addCampaignSuppressions(campaignId: string, lines: string[], by: string, client?: StoreClient): Promise<{ added: number; unreadable: string[] } | string> {
  const supabase = await getStoreClient(client);
  const { data: c, error } = await supabase.from("email_campaigns").select("status").eq("id", campaignId).maybeSingle();
  if (error) throw error;
  if (!c) return "That campaign no longer exists.";
  if (c.status === "sending") return PAUSE_FIRST;
  if (!EDITABLE_STATUSES.includes(c.status)) return "This campaign has finished or was cancelled, so it can't be changed.";
  const unreadable: string[] = [];
  const rows: { campaign_id: string; kind: SuppressionKind; value: string; label: string; created_by: string }[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const entry = guessEntry(line);
    if (!entry) {
      if (line.trim()) unreadable.push(line.trim().slice(0, 80));
      continue;
    }
    const key = `${entry.kind}:${entry.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ campaign_id: campaignId, kind: entry.kind, value: entry.value, label: entry.label, created_by: by });
  }
  if (!rows.length) return { added: 0, unreadable };
  const { data, error: insError } = await suppressionTable(supabase).upsert(rows, { onConflict: "campaign_id,kind,value", ignoreDuplicates: true }).select("id");
  if (insError) throw insError;
  return { added: (data ?? []).length, unreadable };
}

export async function removeCampaignSuppression(campaignId: string, entryId: string, client?: StoreClient): Promise<string | null> {
  const supabase = await getStoreClient(client);
  const { data: c, error } = await supabase.from("email_campaigns").select("status").eq("id", campaignId).maybeSingle();
  if (error) throw error;
  if (c?.status === "sending") return PAUSE_FIRST;
  const { error: delError } = await suppressionTable(supabase).delete().eq("id", entryId).eq("campaign_id", campaignId);
  if (delError) throw delError;
  return null;
}

/** First emails and follow-ups this campaign sent since the start of the team's day (the daily limit counts both). */
export async function sentToday(id: string, client?: StoreClient): Promise<number> {
  const supabase = await getStoreClient(client);
  const dayStart = startOfTeamDay();
  const { data, error } = await supabase
    .from("campaign_recipients")
    .select("sent_at, follow_up_sent_at")
    .eq("campaign_id", id)
    .or(`sent_at.gte.${dayStart},follow_up_sent_at.gte.${dayStart}`)
    .limit(5000);
  if (error) throw error;
  const since = Date.parse(dayStart);
  const today = (at: string | null) => (at && Date.parse(at) >= since ? 1 : 0);
  return data.reduce((n, r) => n + today(r.sent_at) + today(r.follow_up_sent_at), 0);
}

/** Addresses never to email again (opt-outs, bounces, manual). */
export async function getSuppressedEmails(client?: StoreClient): Promise<string[]> {
  const supabase = await getStoreClient(client);
  const out: string[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from("email_suppressions").select("email").order("email").range(from, from + PAGE - 1);
    if (error) throw error;
    out.push(...data.map((r) => r.email.toLowerCase()));
    if (data.length < PAGE) break;
  }
  return out;
}

/** Every lead, cut down to what the composer needs, with the saved views each one is in. */
export async function getAudienceLeads(today: string, client?: StoreClient): Promise<AudienceLead[]> {
  const leads = await getLeads(undefined, client);
  return leads.map((l) => ({
    id: l.id,
    businessName: l.businessName,
    email: l.email,
    contactName: l.prospect?.contactName ?? "",
    title: l.prospect?.contactTitle ?? "",
    city: l.prospect?.city ?? "",
    state: l.prospect?.state ?? "",
    website: l.prospect?.website ?? "",
    phone: l.phone,
    status: l.status,
    source: l.source,
    doNotContact: l.doNotContact,
    callList: l.callList,
    lastContactedAt: l.lastContactedAt,
    lastReplyAt: l.lastReplyAt,
    views: LEAD_VIEWS.filter((v) => v.key !== "all" && matchesView(l, v.key, today)).map((v) => v.key),
  }));
}

/**
 * Sending addresses with what the signature needs, for the composer's Send as switch. A
 * disconnected one is included (marked by its status) so the choice stays visible.
 */
export async function getSendingAccounts(client?: StoreClient): Promise<
  {
    id: string;
    address: string;
    displayName: string;
    provider: string;
    signatureName: string;
    signatureTitle: string;
    signaturePhone: string;
    signatureLines: string;
    status: string;
    mailbox: string | null;
  }[]
> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase
    .from("email_accounts")
    .select("id, address, display_name, provider, signature_name, signature_title, signature_phone, signature_lines, status, mailbox")
    .neq("status", "disabled")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data.map((a) => ({
    id: a.id,
    address: a.address,
    displayName: a.display_name,
    provider: a.provider,
    signatureName: a.signature_name,
    signatureTitle: a.signature_title,
    signaturePhone: a.signature_phone,
    signatureLines: a.signature_lines,
    status: a.status,
    mailbox: a.mailbox,
  }));
}
