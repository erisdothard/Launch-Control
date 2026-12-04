"use server";

import { revalidatePath } from "next/cache";
import { MAX_TOTAL_MB, validAttachment } from "@/lib/email/attachments";
import { buildContext, evaluateAudience, EXCLUDE_LABELS, isValidEmail, type Candidate } from "@/components/compose/audience";
import type { DomainVerdict } from "@/lib/email/addressCheck";
import { undeliverableAddresses, verifyDomains } from "@/lib/email/verifyAddress";
import {
  MAX_ATTACHMENTS,
  MAX_PER_MINUTE,
  MAX_RECIPIENTS,
  MAX_TOTAL_ATTACHMENT_BYTES,
  type CampaignPayload,
  type ComposerTemplate,
  type EmailAttachment,
  DEFAULT_DAILY_LIMIT,
  MAX_DAILY_LIMIT,
  MAX_EXTRA_FOLLOW_UPS,
} from "@/components/compose/types";
import { renderMerge, renderRecipient, teamLocalToUtc, type MergeValues } from "@/lib/email/merge";
import { sendEmail } from "@/lib/email/send";
import { currentCrmUserEmail } from "@/lib/email/session";
import { addTraining } from "@/lib/store/training";
import {
  addCampaignSuppressions,
  blockReasons,
  changeCampaignReminder,
  controlCampaign,
  createCampaign,
  getAudienceLeads,
  getCampaign,
  getDraftEmails,
  getSuppressedEmails,
  removeCampaignSuppression,
  removeDraftRecipient,
  replaceDraft,
  requestRedraft,
  resumeCampaign,
  sendApprovedPart,
  sendDraft,
  setDraftApproval,
  takeOffDraft,
  updateCampaignSettings,
  updateDraftRecipient,
  type CampaignControl,
  type NewRecipient,
} from "@/lib/store/campaigns";
import { markLeadNotAFit } from "@/lib/store/leads";
import { MAX_REDRAFT_NOTE, resumeMessage, splitForSend, validateSettings, type ShownEmail } from "@/lib/campaigns/review";
import { createTemplate, deleteTemplate, updateTemplate } from "@/lib/store/templates";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { teamTodayISO } from "@/lib/leads/followUp";
import { campaignPeers, factsFromMerge, getQueuedAddresses } from "@/lib/store/sendGuards";
import { recipientMixUp } from "@/lib/email/recipientCheck";

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const MAX_SUBJECT = 200;
const MAX_BODY = 20_000;
const MAX_NAME = 120;

function revalidateCampaigns(id?: string) {
  revalidatePath("/admin/campaigns");
  if (id) revalidatePath(`/admin/campaigns/${id}`);
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

function int(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

async function sendingAccount(accountId: string): Promise<{ id: string; address: string; status: string } | null> {
  if (!accountId) return null;
  const supabase = await createServerSupabaseClient();
  const { data } = await supabase.from("email_accounts").select("id, address, status").eq("id", accountId).maybeSingle();
  return data && data.status !== "disabled" ? { id: data.id, address: data.address, status: data.status } : null;
}

async function activeAccount(accountId: string): Promise<{ id: string; address: string } | null> {
  const account = await sendingAccount(accountId);
  return account?.status === "active" ? account : null;
}

function cleanAttachments(value: unknown): EmailAttachment[] | string {
  if (!Array.isArray(value)) return [];
  if (value.length > MAX_ATTACHMENTS) return `Attach at most ${MAX_ATTACHMENTS} files.`;
  const out: EmailAttachment[] = [];
  for (const a of value) {
    const file: EmailAttachment = { name: str(a?.name, 200) || "attachment", path: str(a?.path, 400), size: Number(a?.size) || 0, type: str(a?.type, 100) };
    // Only files a composer uploaded to the private bucket; the same check sendEmail makes.
    if (!validAttachment(file)) return "One of the attachments isn't valid. Remove it and add it again.";
    out.push(file);
  }
  if (out.reduce((n, a) => n + a.size, 0) > MAX_TOTAL_ATTACHMENT_BYTES) return `Attachments add up to more than ${MAX_TOTAL_MB} MB. Most mail servers refuse that.`;
  return out;
}

function cleanCandidates(value: unknown): Candidate[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_RECIPIENTS * 2).map((c) => {
    const values: MergeValues = {};
    if (c && typeof c.values === "object" && c.values) {
      for (const [k, v] of Object.entries(c.values as Record<string, unknown>).slice(0, 40)) {
        if (typeof v === "string" && /^[a-z][a-z0-9_]{0,40}$/.test(k)) values[k] = v.slice(0, 500);
      }
    }
    return {
      email: str(c?.email, 320).trim().toLowerCase(),
      leadId: typeof c?.leadId === "string" && /^[0-9a-f-]{36}$/i.test(c.leadId) ? c.leadId : null,
      values,
      origin: str(c?.origin, 80),
    };
  });
}

/** days, null (no reminder), undefined (not picked yet), or "invalid". */
function reminderChoice(value: unknown): number | null | undefined | "invalid" {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return int(value, 1, 60) ?? "invalid";
}

interface Validated {
  name: string;
  accountId: string;
  includeSignature: boolean;
  subject: string;
  body: string;
  attachments: EmailAttachment[];
  perMinute: number;
  dailyLimit: number;
  skipDays: number;
  scheduledAt: string | null;
  followUp: { days: number; subject: string; body: string; more: { days: number; subject: string; body: string }[] } | null;
  reminderDays: number | null;
  recipients: NewRecipient[];
  pendingCount: number;
}

/** Checks everything the browser sent and works out the recipients again from live data. */
async function validate(p: CampaignPayload, forSending: boolean): Promise<Validated | string> {
  const subject = str(p.subject, MAX_SUBJECT + 1).replace(/[\r\n]+/g, " ").trim();
  const body = str(p.body, MAX_BODY + 1).trim();
  if (forSending && !subject) return "Add a subject in step 2.";
  if (forSending && !body) return "Write the message in step 2.";
  if (subject.length > MAX_SUBJECT) return "The subject is too long. Keep it under 200 characters.";
  if (body.length > MAX_BODY) return "The message is too long.";

  // A draft can be saved as someone whose Outlook needs reconnecting; sending can't start until it's back.
  const account = await sendingAccount(str(p.accountId, 64));
  if (!account) return "Pick who it's from in step 2.";
  if (forSending && account.status !== "active") return `${account.address} needs reconnecting in Settings before this can send. Save it as a draft for now.`;

  const perMinute = int(p.perMinute, 1, MAX_PER_MINUTE);
  if (perMinute === null) return `Pace must be between 1 and ${MAX_PER_MINUTE} emails a minute.`;
  const dailyLimit = int(p.dailyLimit ?? DEFAULT_DAILY_LIMIT, 1, MAX_DAILY_LIMIT);
  if (dailyLimit === null) return `The daily limit must be between 1 and ${MAX_DAILY_LIMIT} emails.`;
  const skipDays = int(p.skipContactedDays, 0, 365);
  if (skipDays === null) return "The recent-contact rule must be 0 to 365 days.";

  let scheduledAt: string | null = null;
  if (p.when?.mode === "schedule") {
    scheduledAt = teamLocalToUtc(str(p.when.date, 10), str(p.when.time, 5));
    if (!scheduledAt) return "Pick a date and time to send.";
    const t = new Date(scheduledAt).getTime();
    if (forSending && t < Date.now() - 5 * 60_000) return "That send time has already passed. Pick a later one, or send now.";
    if (t > Date.now() + 366 * 86_400_000) return "Schedule it within the next year.";
  }

  let followUp: Validated["followUp"] = null;
  if (p.followUp) {
    const days = int(p.followUp.days, 1, 60);
    const fuBody = str(p.followUp.body, MAX_BODY + 1).trim();
    const fuSubject = str(p.followUp.subject, MAX_SUBJECT + 1).replace(/[\r\n]+/g, " ").trim();
    if (days === null) return "Send the follow-up after 1 to 60 days.";
    if (forSending && !fuBody) return "Write the follow-up message, or turn the follow-up off.";
    if (fuBody.length > MAX_BODY || fuSubject.length > MAX_SUBJECT) return "The follow-up is too long.";
    const more: { days: number; subject: string; body: string }[] = [];
    const extra = Array.isArray(p.followUp.more) ? p.followUp.more : [];
    if (extra.length > MAX_EXTRA_FOLLOW_UPS) return `Up to ${MAX_EXTRA_FOLLOW_UPS + 1} follow-ups in all.`;
    for (const [i, step] of extra.entries()) {
      const n = i + 2;
      const stepDays = int(step?.days, 1, 60);
      const stepBody = str(step?.body, MAX_BODY + 1).trim();
      const stepSubject = str(step?.subject, MAX_SUBJECT + 1).replace(/[\r\n]+/g, " ").trim();
      if (stepDays === null) return `Send follow-up ${n} after 1 to 60 days.`;
      if (forSending && !stepBody) return `Write follow-up ${n}, or remove it.`;
      if (stepBody.length > MAX_BODY || stepSubject.length > MAX_SUBJECT) return `Follow-up ${n} is too long.`;
      if (stepBody) more.push({ days: stepDays, subject: stepSubject, body: stepBody });
    }
    followUp = { days, subject: fuSubject, body: fuBody, more };
  }

  // Max picks the follow-up reminder before a campaign sends; a draft may leave it for later.
  const reminder = reminderChoice(p.reminderDays);
  if (reminder === "invalid") return "Pick a follow-up reminder.";
  if (forSending && reminder === undefined) return "Pick when to be reminded to follow up, or No reminder.";

  const attachments = cleanAttachments(p.attachments);
  if (typeof attachments === "string") return attachments;

  const candidates = cleanCandidates(p.candidates);
  const supabase = await createServerSupabaseClient();
  // One email at a time: who already has one waiting in another campaign or the Inbox. A draft being
  // rewritten doesn't count against itself. Can't check, don't save: nothing is queued on a guess.
  const ownDraft = p.draftId && /^[0-9a-f-]{36}$/i.test(p.draftId) ? p.draftId : null;
  const [leads, suppressed, queued] = await Promise.all([getAudienceLeads(teamTodayISO()), getSuppressedEmails(), getQueuedAddresses(supabase, ownDraft)]);
  const overrides = Array.isArray(p.overrides) ? p.overrides.filter((k): k is string => typeof k === "string") : [];
  // Addresses that can only bounce (dead domain, provider typo) are set aside, not sent. A DNS
  // lookup that times out counts as fine: this never blocks the save or drops someone on a guess.
  const undeliverable = await undeliverableAddresses(candidates.map((c) => c.email).filter(isValidEmail));
  const { included, excluded } = evaluateAudience(candidates, buildContext(leads, suppressed, skipDays, overrides, Date.now(), undeliverable, queued));
  if (forSending && included.length === 0) return "Nobody is on the list yet. Add people in step 1.";
  if (included.length > MAX_RECIPIENTS) return `That's more than ${MAX_RECIPIENTS} people. Split it into smaller campaigns.`;

  const edits = p.edits && typeof p.edits === "object" ? p.edits : {};
  const recipients: NewRecipient[] = [
    ...included.map((r) => {
      const edit = edits[r.key];
      const so = edit && typeof edit.subject === "string" ? edit.subject.replace(/[\r\n]+/g, " ").trim().slice(0, MAX_SUBJECT) : "";
      const bo = edit && typeof edit.body === "string" ? edit.body.trim().slice(0, MAX_BODY) : "";
      return {
        email: r.email,
        leadId: r.leadId,
        merge: r.values,
        subjectOverride: so || null,
        bodyOverride: bo || null,
        status: "pending" as const,
        skipReason: null,
      };
    }),
    // Left-out people are kept (as skipped, with the reason) so the campaign shows who didn't get it.
    ...excluded
      .filter((r) => r.email && r.excluded !== "duplicate" && r.excluded !== "missing_email")
      .map((r) => ({
        email: r.email,
        leadId: r.leadId,
        merge: r.values,
        subjectOverride: null,
        bodyOverride: null,
        status: "skipped" as const,
        // Can't-receive and already-waiting reasons are already a plain sentence.
        skipReason: !r.excluded ? null : (r.excluded === "undeliverable" || r.excluded === "queued") && r.detail ? r.detail : EXCLUDE_LABELS[r.excluded].title + (r.detail ? ` (${r.detail})` : ""),
      })),
  ];

  return {
    name: str(p.name, MAX_NAME).trim() || subject || "Untitled campaign",
    accountId: account.id,
    includeSignature: p.includeSignature !== false,
    subject,
    body,
    attachments,
    perMinute,
    dailyLimit,
    skipDays,
    scheduledAt,
    followUp,
    reminderDays: reminder ?? null,
    recipients,
    pendingCount: included.length,
  };
}

/**
 * Saves the composer: as a draft to finish later, or for sending (now, or at the scheduled time).
 * The worker's every-minute call to /api/automation/send-campaigns does the actual sending.
 */
export async function saveCampaignAction(
  payload: CampaignPayload,
  intent: "draft" | "send"
): Promise<ActionResult<{ id: string; count: number }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  try {
    const v = await validate(payload, intent === "send");
    if (typeof v === "string") return { ok: false, error: v };
    const campaign = {
      name: v.name,
      accountId: v.accountId,
      subject: v.subject,
      bodyText: v.body,
      attachments: v.attachments,
      status: intent === "send" ? ("scheduled" as const) : ("draft" as const),
      scheduledAt: v.scheduledAt,
      perMinute: v.perMinute,
      dailyLimit: v.dailyLimit,
      skipContactedDays: v.skipDays,
      followUpAfterDays: v.followUp?.days ?? null,
      followUpSubject: v.followUp ? v.followUp.subject || null : null,
      followUpBody: v.followUp?.body ?? null,
      followUpMore: v.followUp?.more ?? [],
      includeSignature: v.includeSignature,
      followUpReminderDays: v.reminderDays,
      createdBy: user,
    };
    let id: string;
    if (payload.draftId && /^[0-9a-f-]{36}$/i.test(payload.draftId)) {
      const replaced = await replaceDraft(payload.draftId, campaign, v.recipients);
      if (!replaced) return { ok: false, error: "That draft was already sent or deleted. Start a new campaign." };
      id = payload.draftId;
    } else {
      // Duplicated from another campaign: that campaign's own leave-out list is copied onto this one.
      const copiedFrom = typeof payload.copiedFromId === "string" && UUID.test(payload.copiedFromId) ? payload.copiedFromId : null;
      id = await createCampaign(campaign, v.recipients, undefined, copiedFrom);
    }
    revalidateCampaigns(id);
    return { ok: true, id, count: v.pendingCount };
  } catch {
    return { ok: false, error: "Couldn't save the campaign. Nothing was sent. Try again in a moment." };
  }
}

const MAX_CHECK_DOMAINS = 200;
const DOMAIN = /^[a-z0-9.-]{3,253}$/;

/**
 * The composer's live check, one call per batch of new domains (debounced in the browser): which of
 * these domains can't receive email, and why. Only bad verdicts come back; a domain left out is fine
 * or couldn't be checked. Save runs the same check again, so this only has to be helpful, not trusted.
 */
export async function checkDomainsAction(domains: string[]): Promise<ActionResult<{ bad: Record<string, DomainVerdict> }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  const clean = (Array.isArray(domains) ? domains : [])
    .filter((d): d is string => typeof d === "string")
    .map((d) => d.trim().toLowerCase())
    .filter((d) => DOMAIN.test(d))
    .slice(0, MAX_CHECK_DOMAINS);
  try {
    const verdicts = await verifyDomains(clean, 8_000);
    const bad: Record<string, DomainVerdict> = {};
    for (const [domain, v] of verdicts) if (v.status === "bad") bad[domain] = v;
    return { ok: true, bad };
  } catch {
    return { ok: false, error: "Couldn't check the addresses right now. They'll be checked again when you save." };
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One email as saved: its own words (null: the shared ones) and whether it is approved. */
export interface SavedEmail {
  subjectOverride: string | null;
  bodyOverride: string | null;
  approved: boolean;
}

/**
 * Saves one person's email on a draft: the review page's autosave and Save. `gone` means it can't
 * be saved any more (taken off, sent, or being rewritten), so the page stops retrying.
 */
export async function editDraftEmailAction(
  campaignId: string,
  recipientId: string,
  subject: string,
  body: string
): Promise<{ ok: true; saved: SavedEmail } | { ok: false; error: string; gone?: boolean }> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(campaignId) || !UUID.test(recipientId)) return { ok: false, error: "That email doesn't exist.", gone: true };
  const s = str(subject, MAX_SUBJECT + 1).replace(/[\r\n]+/g, " ").trim();
  const b = str(body, MAX_BODY + 1).trim();
  if (!s) return { ok: false, error: "Add a subject." };
  if (!b) return { ok: false, error: "The email is empty." };
  if (s.length > MAX_SUBJECT) return { ok: false, error: "The subject is too long." };
  if (b.length > MAX_BODY) return { ok: false, error: "The email is too long." };
  try {
    const result = await updateDraftRecipient(campaignId, recipientId, { subject: s, body: b });
    if (typeof result === "string") return { ok: false, error: result, gone: true };
    revalidateCampaigns(campaignId);
    return { ok: true, saved: { subjectOverride: result.subjectOverride, bodyOverride: result.bodyOverride, approved: Boolean(result.approvedAt) } };
  } catch (err) {
    console.error("editDraftEmailAction failed", campaignId, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't save. Trying again." };
  }
}

/** Takes one person off a draft. */
export async function removeDraftPersonAction(campaignId: string, recipientId: string): Promise<ActionResult> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(campaignId) || !UUID.test(recipientId)) return { ok: false, error: "That person isn't on this list." };
  try {
    const error = await removeDraftRecipient(campaignId, recipientId);
    revalidateCampaigns(campaignId);
    return error ? { ok: false, error } : { ok: true };
  } catch (err) {
    console.error("removeDraftPersonAction failed", campaignId, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't remove them. Try again." };
  }
}

/**
 * "Not a fit": off this batch, and the lead closed as lost with the reason "Not a fit", so nobody
 * drafts to them again (the Outreach Writer only drafts new leads, and reads a person taken off one
 * of its batches as a no).
 */
export async function notAFitAction(campaignId: string, recipientId: string, reason?: string): Promise<ActionResult> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(campaignId) || !UUID.test(recipientId)) return { ok: false, error: "That person isn't on this list." };
  let off: Awaited<ReturnType<typeof takeOffDraft>>;
  try {
    off = await takeOffDraft(campaignId, recipientId);
  } catch (err) {
    console.error("notAFitAction failed", campaignId, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't take them off. Try again." };
  }
  revalidateCampaigns(campaignId);
  if (typeof off === "string") return { ok: false, error: off };
  if (off.leadId) {
    try {
      await markLeadNotAFit(off.leadId, undefined, typeof reason === "string" ? reason : undefined);
      revalidatePath("/admin/leads");
      revalidatePath(`/admin/leads/${off.leadId}`);
    } catch (err) {
      console.error("notAFitAction: lead not closed", off.leadId, err instanceof Error ? err.message : err);
      return { ok: false, error: "Taken off this list, but the lead couldn't be closed. Close it as not a fit on the lead's page." };
    }
  }
  return { ok: true };
}

const MAX_BULK = 500;

function cleanIds(value: unknown): string[] {
  return (Array.isArray(value) ? value : []).filter((v): v is string => typeof v === "string" && UUID.test(v)).slice(0, MAX_BULK);
}

/**
 * Approve (or take back approval of) emails on a draft. Each approval holds only if the saved words
 * are still the ones on screen; the rest come back with why.
 */
export async function approveDraftEmailsAction(
  campaignId: string,
  shown: ShownEmail[],
  approve: boolean
): Promise<ActionResult<{ done: string[]; refused: { id: string; reason: string }[] }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(campaignId) || !Array.isArray(shown)) return { ok: false, error: "Reload the page and try again." };
  const items = shown
    .filter((e) => e && typeof e.id === "string" && UUID.test(e.id))
    .slice(0, MAX_BULK)
    .map((e) => ({ id: e.id, shown: { subject: str(e.subject, MAX_SUBJECT * 2), body: str(e.body, MAX_BODY * 2) } }));
  try {
    const result = await setDraftApproval(campaignId, items, approve === true, user);
    if (typeof result === "string") return { ok: false, error: result };
    revalidateCampaigns(campaignId);
    return { ok: true, ...result };
  } catch (err) {
    console.error("approveDraftEmailsAction failed", campaignId, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't save the approvals. Try again." };
  }
}

/** Sends emails back to the Outreach Writer for a rewrite, with an optional note for it. */
/**
 * Send emails back to the writer. With `remember`, the note is also saved as a standing correction in
 * Training (training_items, section "rule"), so the writer follows it on every email from now on.
 */
export async function requestRewriteAction(
  campaignId: string,
  ids: string[],
  note: string,
  remember = false
): Promise<ActionResult<{ requested: string[]; remembered: boolean }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(campaignId)) return { ok: false, error: "That campaign doesn't exist." };
  const clean = cleanIds(ids);
  if (!clean.length) return { ok: false, error: "Tick the emails to rewrite first." };
  const n = str(note, MAX_REDRAFT_NOTE + 1).replace(/[\r\n]+/g, " ").trim();
  if (n.length > MAX_REDRAFT_NOTE) return { ok: false, error: "Keep the note under 1,000 characters." };
  try {
    const result = await requestRedraft(campaignId, clean, n);
    if (typeof result === "string") return { ok: false, error: result };
    revalidateCampaigns(campaignId);
    let remembered = false;
    if (remember === true && n && result.requested.length) {
      const saved = await addTraining({ section: "rule", title: "", body: n, note: "", kind: null, industry: "" }, "correction", user);
      remembered = saved.ok;
      if (saved.ok) revalidatePath("/admin/training");
    }
    return { ok: true, requested: result.requested, remembered };
  } catch (err) {
    console.error("requestRewriteAction failed", campaignId, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't ask for the rewrite. Try again." };
  }
}

/** One email as the review page shows it now. */
export interface DraftEmailState {
  id: string;
  subject: string;
  body: string;
  subjectOverride: string | null;
  bodyOverride: string | null;
  approved: boolean;
  rewriting: boolean;
}

/** The current words and state of some emails on a draft: the review page checks on rewrites with it. */
export async function draftEmailsAction(campaignId: string, ids: string[]): Promise<ActionResult<{ emails: DraftEmailState[] }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(campaignId)) return { ok: false, error: "That campaign doesn't exist." };
  try {
    const d = await getDraftEmails(campaignId, cleanIds(ids));
    if (!d) return { ok: false, error: "This one was deleted. Reload the page." };
    return {
      ok: true,
      emails: d.recipients
        .filter((r) => r.status === "pending")
        .map((r) => ({
          id: r.id,
          ...renderRecipient(r, d.subject, d.body),
          subjectOverride: r.subjectOverride,
          bodyOverride: r.bodyOverride,
          approved: Boolean(r.approvedAt),
          rewriting: Boolean(r.redraftRequestedAt),
        })),
    };
  } catch {
    return { ok: false, error: "Couldn't check. Trying again shortly." };
  }
}

/**
 * Sends the approved emails of a draft, from the review page (Max, 2026-12-03). Refuses unless the
 * approved emails are exactly the ones the page showed, word for word. Runs the checks a new
 * campaign gets (opted out, do not contact, call list, dead address, emailed recently) and the
 * database's send_block_reason as a cold email; anyone who fails one is left out with the reason.
 * Everyone not approved stays in a draft (sendApprovedPart); with everyone approved it is the old
 * "send it all". The sender re-checks every email again as it goes.
 */
export async function sendApprovedAction(
  campaignId: string,
  dailyLimit: number,
  reminderDays: number | null,
  includeSignature: boolean,
  shownApproved: ShownEmail[]
): Promise<ActionResult<{ campaignId: string; count: number; skipped: number; skippedWhy: string[]; held: number }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(campaignId)) return { ok: false, error: "That campaign doesn't exist." };
  const limit = int(dailyLimit, 1, MAX_DAILY_LIMIT);
  if (limit === null) return { ok: false, error: "Pick how many a day." };
  const reminder = reminderChoice(reminderDays);
  if (reminder === undefined || reminder === "invalid") return { ok: false, error: "Pick when to be reminded to follow up, or No reminder." };
  if (!Array.isArray(shownApproved)) return { ok: false, error: "Reload the page and try again." };
  try {
    const c = await getCampaign(campaignId);
    if (!c || c.status !== "draft") return { ok: false, error: "This one was already sent or deleted. Reload the page." };
    const account = await activeAccount(c.accountId ?? "");
    if (!account) return { ok: false, error: c.accountId ? `${c.fromAddress ?? "The sending address"} needs reconnecting in Settings first.` : "Pick the address it's sent from first: Change settings and follow-ups." };
    const pending = c.recipients.filter((r) => r.status === "pending");
    if (pending.length === 0) return { ok: false, error: "Nobody is on the list." };

    const split = splitForSend(
      pending.map((r) => ({ id: r.id, ...renderRecipient(r, c.subject, c.bodyText), approved: Boolean(r.approvedAt), rewriting: Boolean(r.redraftRequestedAt) })),
      shownApproved.map((e) => ({ id: String(e?.id), subject: String(e?.subject ?? ""), body: String(e?.body ?? "") }))
    );
    if (!split.ok) return { ok: false, error: split.error };
    const going = new Set(split.approved);
    const approved = pending.filter((r) => going.has(r.id));

    const candidates: Candidate[] = approved.map((r) => ({ email: r.email, leadId: r.leadId, values: r.merge, origin: "draft" }));
    const supabase = await createServerSupabaseClient();
    const [leads, suppressed, undeliverable, queued, peers] = await Promise.all([
      getAudienceLeads(teamTodayISO()),
      getSuppressedEmails(),
      undeliverableAddresses(approved.map((r) => r.email).filter(isValidEmail)),
      // One email at a time: anyone with an email already waiting elsewhere is left out with why.
      getQueuedAddresses(supabase, campaignId),
      campaignPeers(supabase, campaignId),
    ]);
    const { excluded } = evaluateAudience(candidates, buildContext(leads, suppressed, c.skipContactedDays, [], Date.now(), undeliverable, queued));
    // Every row per address: a duplicate address leaves out the later copies, any other reason all of them.
    const rowsByEmail = new Map<string, string[]>();
    for (const r of approved) {
      const k = r.email.trim().toLowerCase();
      rowsByEmail.set(k, [...(rowsByEmail.get(k) ?? []), r.id]);
    }
    const skipIds = new Map<string, string>();
    for (const r of excluded) {
      if (!r.excluded) continue;
      const ids = rowsByEmail.get(r.email) ?? [];
      const reason = (r.excluded === "undeliverable" || r.excluded === "queued") && r.detail ? r.detail : EXCLUDE_LABELS[r.excluded].title + (r.detail ? ` (${r.detail})` : "");
      for (const id of r.excluded === "duplicate" ? ids.slice(1) : ids) if (!skipIds.has(id)) skipIds.set(id, reason);
    }
    // The right person: an email that names another company, or greets another person, on this list
    // is left out here with the reason. The sender makes the same check again as it goes.
    for (const r of approved) {
      if (skipIds.has(r.id)) continue;
      const shown = renderRecipient(r, c.subject, c.bodyText);
      const mixUp = recipientMixUp(shown.subject, shown.body, factsFromMerge(r.merge), peers.filter((p) => p.id !== r.id), `${c.subject}\n${c.bodyText}`);
      if (mixUp) skipIds.set(r.id, `Not sent: ${mixUp}. Check the email and send it to them yourself if it is right.`);
    }
    // The database's own answer, as a first (cold) email: the suppression list, existing relationships.
    let blocked: Map<string, string>;
    try {
      blocked = await blockReasons(approved.filter((r) => !skipIds.has(r.id)).map((r) => ({ id: r.id, email: r.email, leadId: r.leadId })), true, undefined, campaignId);
    } catch (err) {
      console.error("sendApprovedAction: send_block_reason failed", campaignId, err instanceof Error ? err.message : err);
      return { ok: false, error: "Couldn't check the do-not-contact list just now. Nothing was sent. Try again in a moment." };
    }
    for (const [id, reason] of blocked) skipIds.set(id, reason);
    const skips = [...skipIds].map(([id, reason]) => ({ id, reason }));
    const skippedWhy = [...new Set(skips.map((s) => s.reason))].slice(0, 5);
    if (skips.length === approved.length) {
      return { ok: false, error: `None of the approved emails can be sent: ${skippedWhy.slice(0, 3).join("; ")}. Nothing was sent.` };
    }

    const out = { count: approved.length - skips.length, skipped: skips.length, skippedWhy, held: split.held.length };
    if (!split.held.length) {
      const error = await sendDraft(campaignId, limit, reminder, includeSignature === true, skips);
      revalidateCampaigns(campaignId);
      return error ? { ok: false, error } : { ok: true, campaignId, ...out };
    }
    const result = await sendApprovedPart(campaignId, split.approved, limit, reminder, includeSignature === true, skips, createServiceRoleClient());
    revalidateCampaigns(campaignId);
    if (typeof result === "string") return { ok: false, error: result };
    revalidateCampaigns(result.id);
    return { ok: true, campaignId: result.id, ...out };
  } catch (err) {
    console.error("sendApprovedAction failed", campaignId, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't send. Nothing went out. Try again." };
  }
}

export async function controlCampaignAction(id: string, action: CampaignControl): Promise<ActionResult<{ message?: string }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "That campaign doesn't exist." };
  if (!["pause", "resume", "cancel", "delete_draft"].includes(action)) return { ok: false, error: "Unknown action." };
  try {
    if (action === "resume") {
      // Everyone still queued is checked again before anything goes; a failed check keeps it paused.
      let result: Awaited<ReturnType<typeof resumeCampaign>>;
      try {
        result = await resumeCampaign(id);
      } catch (err) {
        console.error("resume re-check failed", id, err instanceof Error ? err.message : err);
        revalidateCampaigns(id);
        return { ok: false, error: "Couldn't check the queued emails against the do-not-contact list, so it stays paused. Try again in a moment." };
      }
      revalidateCampaigns(id);
      return typeof result === "string" ? { ok: false, error: result } : { ok: true, message: resumeMessage(result) };
    }
    const error = await controlCampaign(id, action);
    revalidateCampaigns(id);
    return error ? { ok: false, error } : { ok: true };
  } catch {
    return { ok: false, error: "Couldn't change the campaign. Try again in a moment." };
  }
}

/**
 * Changes a campaign that is a draft, scheduled or paused: pace, sending address, signature, the
 * shared words and the follow-ups. Refused while it is sending (pause it first).
 */
export async function updateCampaignSettingsAction(id: string, input: unknown): Promise<ActionResult> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(id)) return { ok: false, error: "That campaign doesn't exist." };
  const s = validateSettings(input, MAX_DAILY_LIMIT);
  if (typeof s === "string") return { ok: false, error: s };
  try {
    const account = await activeAccount(s.accountId);
    if (!account) return { ok: false, error: "That address needs reconnecting in Settings before it can send. Pick another." };
    const error = await updateCampaignSettings(id, s);
    revalidateCampaigns(id);
    return error ? { ok: false, error } : { ok: true };
  } catch (err) {
    console.error("updateCampaignSettingsAction failed", id, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't save the changes. Try again." };
  }
}

/** Adds lines (addresses, websites or company names) to one campaign's own leave-out list. */
export async function addCampaignSuppressionsAction(id: string, text: string): Promise<ActionResult<{ added: number; unreadable: string[] }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(id)) return { ok: false, error: "That campaign doesn't exist." };
  const lines = str(text, 20_000).split(/[\n,;]+/).map((l) => l.trim()).filter(Boolean).slice(0, 500);
  if (!lines.length) return { ok: false, error: "Type an email address, a website or a company name first." };
  try {
    const result = await addCampaignSuppressions(id, lines, user);
    if (typeof result === "string") return { ok: false, error: result };
    revalidateCampaigns(id);
    return { ok: true, ...result };
  } catch (err) {
    console.error("addCampaignSuppressionsAction failed", id, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't save that. Nothing was added. Try again." };
  }
}

export async function removeCampaignSuppressionAction(id: string, entryId: string): Promise<ActionResult> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!UUID.test(id) || !UUID.test(entryId)) return { ok: false, error: "That entry doesn't exist." };
  try {
    const error = await removeCampaignSuppression(id, entryId);
    revalidateCampaigns(id);
    return error ? { ok: false, error } : { ok: true };
  } catch (err) {
    console.error("removeCampaignSuppressionAction failed", id, err instanceof Error ? err.message : err);
    return { ok: false, error: "Couldn't remove that. Try again." };
  }
}

/** Change the follow-up reminder on a campaign that is already going or gone; its waiting leads move too. */
export async function changeCampaignReminderAction(id: string, reminderDays: unknown): Promise<ActionResult<{ moved: number }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to continue." };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "That campaign doesn't exist." };
  const reminder = reminderChoice(reminderDays);
  if (reminder === undefined || reminder === "invalid") return { ok: false, error: "Pick when to be reminded to follow up, or No reminder." };
  try {
    const result = await changeCampaignReminder(id, reminder);
    if (typeof result === "string") return { ok: false, error: result };
    revalidateCampaigns(id);
    revalidatePath("/admin/leads");
    revalidatePath("/admin/dashboard");
    return { ok: true, moved: result.moved };
  } catch {
    return { ok: false, error: "Couldn't change the reminder. Try again in a moment." };
  }
}

/**
 * Sends ONE copy, merged for the recipient being previewed, to the signed-in person's own address,
 * so they can see it in their inbox before it goes out. Subject starts with [Test].
 */
export async function sendTestAction(input: {
  accountId: string;
  subject: string;
  body: string;
  values: MergeValues;
  attachments: EmailAttachment[];
  includeSignature?: boolean;
}): Promise<ActionResult<{ to: string }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to send a test." };
  const account = await activeAccount(str(input.accountId, 64));
  if (!account) return { ok: false, error: "That address needs reconnecting in Settings before it can send a test." };
  const values: MergeValues = {};
  for (const [k, v] of Object.entries(input.values ?? {})) if (typeof v === "string") values[k] = v.slice(0, 500);
  const subject = renderMerge(str(input.subject, MAX_SUBJECT), values).replace(/[\r\n]+/g, " ").trim();
  const body = renderMerge(str(input.body, MAX_BODY), values).trim();
  if (!subject || !body) return { ok: false, error: "Add a subject and a message first." };
  const attachments = cleanAttachments(input.attachments);
  if (typeof attachments === "string") return { ok: false, error: attachments };
  const result = await sendEmail({
    accountId: account.id,
    to: user,
    subject: `[Test] ${subject}`,
    body,
    attachments,
    leadId: null,
    campaignId: null,
    includeSignature: input.includeSignature !== false,
    sentBy: user,
  });
  return result.ok ? { ok: true, to: user } : { ok: false, error: result.error };
}

export async function saveTemplateAction(input: {
  id?: string | null;
  name: string;
  subject: string;
  bodyText: string;
}): Promise<ActionResult<{ template: ComposerTemplate }>> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again to save templates." };
  const name = str(input.name, 81).trim();
  const subject = str(input.subject, MAX_SUBJECT + 1).replace(/[\r\n]+/g, " ").trim();
  const bodyText = str(input.bodyText, MAX_BODY + 1).trim();
  if (!name) return { ok: false, error: "Give the template a name." };
  if (name.length > 80) return { ok: false, error: "Keep the name under 80 characters." };
  if (!subject && !bodyText) return { ok: false, error: "Write a subject or a message to save." };
  if (subject.length > MAX_SUBJECT || bodyText.length > MAX_BODY) return { ok: false, error: "That template is too long." };
  try {
    const t =
      input.id && /^[0-9a-f-]{36}$/i.test(input.id)
        ? await updateTemplate(input.id, { name, subject, bodyText })
        : await createTemplate({ name, subject, bodyText }, user);
    if (!t) return { ok: false, error: "That template was deleted. Save it as a new one." };
    return { ok: true, template: { id: t.id, name: t.name, subject: t.subject, bodyText: t.bodyText } };
  } catch {
    return { ok: false, error: "Couldn't save the template. Try again." };
  }
}

export async function deleteTemplateAction(id: string): Promise<ActionResult> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again." };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "That template doesn't exist." };
  try {
    await deleteTemplate(id);
    return { ok: true };
  } catch {
    return { ok: false, error: "Couldn't delete the template. Try again." };
  }
}
