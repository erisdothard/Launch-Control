// The rules behind reviewing, sending and describing a campaign (Max's Explee list, 2026-12-03:
// approve each email, send only the approved ones, edit a paused campaign, see what it is doing).
// Pure: no server imports, so the review page, the server actions and node's test runner share it.
import { SEND_WINDOW, hourWords, sendWindowProgress, type SendWindow } from "@/lib/email/sendWindow";
import { BOUNCE_CHECK_FAILED, isBouncePause } from "@/lib/campaigns/sendChecks";
import { MAX_EXTRA_FOLLOW_UPS, MAX_PER_MINUTE } from "@/components/compose/types";

export const MAX_SUBJECT = 200;
export const MAX_BODY = 20_000;
export const MAX_REDRAFT_NOTE = 1000;

// --- sending only what was approved ----------------------------------------------------------------

/** One email as the review page showed it: the words exactly as the sender renders them. */
export interface ShownEmail {
  id: string;
  subject: string;
  body: string;
}

/** One pending email as the database has it now, rendered the same way. */
export interface PendingEmail extends ShownEmail {
  approved: boolean;
  rewriting: boolean;
}

export type SendSplit = { ok: true; approved: string[]; held: string[] } | { ok: false; error: string };

export const CHANGED_SINCE_READ = "Something changed since you opened this page (an email was edited, approved or rewritten). Reload the page, read it again, then send.";

/**
 * Which pending emails go out: the approved ones, only if they are exactly the approved emails the
 * page showed, word for word. Everything else (not approved, or being rewritten) is held back.
 */
export function splitForSend(pending: PendingEmail[], shown: ShownEmail[]): SendSplit {
  const byId = new Map(shown.map((s) => [String(s?.id), s]));
  const approved = pending.filter((p) => p.approved && !p.rewriting);
  if (byId.size !== shown.length) return { ok: false, error: CHANGED_SINCE_READ };
  const differs = approved.some((p) => {
    const s = byId.get(p.id);
    return !s || s.subject !== p.subject || s.body !== p.body;
  });
  if (differs || approved.length !== byId.size) return { ok: false, error: CHANGED_SINCE_READ };
  if (approved.length === 0) return { ok: false, error: "Approve at least one email first. Nothing was sent." };
  if (approved.some((p) => !p.subject.trim() || !p.body.trim())) return { ok: false, error: "One of the approved emails is empty. Edit it first." };
  const ids = new Set(approved.map((p) => p.id));
  return { ok: true, approved: [...ids], held: pending.filter((p) => !ids.has(p.id)).map((p) => p.id) };
}

/** The name of the draft that keeps the emails nobody approved yet. */
export function heldDraftName(name: string): string {
  const suffix = " · not yet approved";
  const base = name.trim() || "Untitled campaign";
  return base.endsWith(suffix) ? base : `${base}${suffix}`.slice(0, 120);
}

// --- when it goes out, in words ---------------------------------------------------------------------

const HOUR_MS = 3_600_000;

/** The first moment at or after `now` inside the sending window (weekdays, business hours, team time). */
export function nextSendStart(now: Date, tz: string, window: SendWindow = SEND_WINDOW): Date {
  if (sendWindowProgress(now, tz, window) !== null) return now;
  // Windows open on the hour, so whole hours from the next one find the opening exactly.
  let t = new Date(Math.ceil(now.getTime() / HOUR_MS) * HOUR_MS);
  for (let i = 0; i < 24 * 8; i++, t = new Date(t.getTime() + HOUR_MS)) {
    if (sendWindowProgress(t, tz, window) !== null) return t;
  }
  return t;
}

/** The next window that opens after today's has closed: where today's batch is done, tomorrow's starts. */
export function nextWindowAfterToday(now: Date, tz: string, window: SendWindow = SEND_WINDOW): Date {
  let t = new Date(Math.ceil(now.getTime() / HOUR_MS) * HOUR_MS);
  for (let i = 0; i < 24 && sendWindowProgress(t, tz, window) !== null; i++) t = new Date(t.getTime() + HOUR_MS);
  return nextSendStart(t, tz, window);
}

function dayKey(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "5 pm", "8:30 am": a clock time the way people say it. */
export function clockWords(d: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const minute = get("minute");
  return `${get("hour")}${minute && minute !== "00" ? `:${minute}` : ""} ${get("dayPeriod").toLowerCase()}`;
}

/** "now", "today at 1 pm", "tomorrow at 8 am", "Monday at 8 am", "December 14 at 8 am". */
export function whenWords(at: Date, now: Date, tz: string): string {
  if (at.getTime() - now.getTime() < 60_000) return "now";
  const days = Math.round((Date.parse(dayKey(at, tz)) - Date.parse(dayKey(now, tz))) / 86_400_000);
  const clock = clockWords(at, tz);
  if (days === 0) return `today at ${clock}`;
  if (days === 1) return `tomorrow at ${clock}`;
  const fmt = days < 7 ? { weekday: "long" as const } : { month: "long" as const, day: "numeric" as const };
  return `${new Intl.DateTimeFormat("en-US", { timeZone: tz, ...fmt }).format(at)} at ${clock}`;
}

const emails = (n: number) => `${n} ${n === 1 ? "email" : "emails"}`;

/** The send button's question: what goes, at what pace, from when, and what stays behind. */
export function sendConfirmText(p: { approved: number; held: number; dailyLimit: number; start: string }): string {
  const go = `${p.approved} approved ${p.approved === 1 ? "email goes" : "emails go"} out at ${p.dailyLimit} a weekday, starting ${p.start}.`;
  if (!p.held) return go;
  return `${go} ${p.held} not approved ${p.held === 1 ? "stays" : "stay"} in a draft for later.`;
}

// --- why it paused, and what it is doing ------------------------------------------------------------

/** Why a campaign is paused, in plain words. The sender stores the mail server's own text. */
export function pauseReasonWords(reason: string | null | undefined): string {
  const r = (reason ?? "").trim();
  // The sender's own "bounce check could not run" note is not why a person paused it.
  if (!r || r === BOUNCE_CHECK_FAILED) return "Someone on the team paused it.";
  if (isBouncePause(r)) return "Too many of its emails bounced, so the CRM stopped it to protect the mailbox. Check the addresses on the list before you resume.";
  if (/daily (sending )?limit|daily_cap|quota|has sent \d+ emails/i.test(r)) return "The mailbox reached its daily sending limit. It can send again tomorrow.";
  if (/reconnect|invalid_grant|unauthori[sz]ed|\b401\b|token/i.test(r)) return "The sending mailbox needs reconnecting in Settings.";
  if (/throttl|rate limit|too many|try again later|\b4\.7\.\d+\b|\b421\b|\b451\b|\b452\b/i.test(r)) return "The mail provider asked us to slow down.";
  if (/\b552\b|\b5\.3\.4\b|too large|size/i.test(r)) return "An email was too large for the mail provider.";
  if (/\b5\.7\.\d+\b|blocked|spam|policy|reputation/i.test(r)) return "The mail provider refused to send from this mailbox. It may be flagged; check it before resuming.";
  return "Sending stopped because of a problem with the sending mailbox.";
}

export interface ActivityInput {
  status: string;
  pending: number;
  /** First emails and follow-ups this campaign sent since the start of the team's day. */
  sentToday: number;
  dailyLimit: number;
  scheduledAt: string | null;
  /** People who were emailed and still have a follow-up to come. */
  followUpsWaiting: number;
  now: Date;
  tz: string;
  /** The team's sending hours (Settings); the default window when left out. */
  window?: SendWindow;
  /** The campaign's cap on people emailed, and how many first emails are out. */
  maxLeads?: number | null;
  firstEmailsSent?: number;
}

/** What the campaign is doing right now, in one plain sentence. */
export function campaignActivity(a: ActivityInput): string {
  const window = a.window ?? SEND_WINDOW;
  const later = (d: Date) => whenWords(d, a.now, a.tz);
  const end = hourWords(window.endHour);
  const inWindow = sendWindowProgress(a.now, a.tz, window) !== null;
  const capped = typeof a.maxLeads === "number" && a.maxLeads > 0 && (a.firstEmailsSent ?? 0) >= a.maxLeads;
  switch (a.status) {
    case "draft":
      return "Waiting for approval. Nothing goes out until you send.";
    case "paused":
      return a.pending
        ? `Paused with ${emails(a.pending)} queued. Nothing goes out until you resume.`
        : "Paused. Nothing goes out until you resume.";
    case "cancelled":
      return "Cancelled. Nothing more goes out.";
    case "sent":
      return a.followUpsWaiting ? `Finished. Follow-ups still go to ${a.followUpsWaiting} ${a.followUpsWaiting === 1 ? "person" : "people"} who haven't replied.` : "Finished.";
    case "scheduled":
      if (a.scheduledAt && Date.parse(a.scheduledAt) > a.now.getTime()) return `Scheduled: the first emails go out ${later(nextSendStart(new Date(a.scheduledAt), a.tz, window))}.`;
      return `Starting: the first emails go out ${later(nextSendStart(a.now, a.tz, window))}.`;
    default: {
      if (!a.pending) {
        return a.followUpsWaiting ? `All first emails are out. Follow-ups go to ${a.followUpsWaiting} ${a.followUpsWaiting === 1 ? "person" : "people"} who haven't replied.` : "Finishing up.";
      }
      // The sender finishes it on its next pass and marks what is queued "held back".
      if (capped) return `Finishing: it has emailed its maximum of ${a.maxLeads} ${a.maxLeads === 1 ? "person" : "people"}. ${emails(a.pending)} still queued will not be sent and will be marked held back. To email them, duplicate the campaign.`;
      if (!inWindow) return `Resting outside sending hours. ${emails(a.pending)} queued; the next go out ${later(nextSendStart(a.now, a.tz, window))}.`;
      if (a.sentToday >= a.dailyLimit) return `Done for today: ${a.dailyLimit} went out. ${emails(a.pending)} queued; the next go out ${later(nextWindowAfterToday(a.now, a.tz, window))}.`;
      return `Sending: ${a.sentToday} of today's ${a.dailyLimit} ${a.sentToday === 1 ? "is" : "are"} out; the rest go out by ${end}.`;
    }
  }
}

/** What Resume says when the re-check took people off. */
export function resumeMessage(r: { taken: { reason: string }[]; followUpsStopped: { reason: string }[] }): string {
  const why = (list: { reason: string }[]) => {
    const counts = new Map<string, number>();
    for (const x of list) counts.set(x.reason, (counts.get(x.reason) ?? 0) + 1);
    return [...counts].map(([reason, n]) => (n > 1 ? `${reason} (${n})` : reason)).join("; ");
  };
  const parts = ["Resumed."];
  if (r.taken.length) parts.push(`${r.taken.length} queued ${r.taken.length === 1 ? "email was" : "emails were"} taken off: ${why(r.taken)}.`);
  if (r.followUpsStopped.length) parts.push(`Follow-ups stopped for ${r.followUpsStopped.length} ${r.followUpsStopped.length === 1 ? "person" : "people"}: ${why(r.followUpsStopped)}.`);
  if (parts.length === 1) parts.push("Everyone still queued passed the do-not-contact checks.");
  return parts.join(" ");
}

// --- editing a campaign that isn't sending ----------------------------------------------------------

export interface FollowUpInput {
  days: number;
  subject: string;
  body: string;
}

export interface CampaignSettings {
  accountId: string;
  dailyLimit: number;
  perMinute: number;
  includeSignature: boolean;
  subject: string;
  body: string;
  followUp: (FollowUpInput & { more: FollowUpInput[] }) | null;
  /** The most people this campaign emails; null for no cap. Undefined: leave what is stored. */
  maxLeads?: number | null;
  /** Instructions and the offer, for a batch the AI wrote. Undefined: leave what is stored. */
  agentNote?: string;
}

export const MAX_CAMPAIGN_LEADS = 5000;
export const MAX_AGENT_NOTE = 2000;

function int(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

function str(value: unknown, max: number): string {
  return typeof value === "string" ? value.slice(0, max) : "";
}

const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

/**
 * Checks settings sent from the campaign page, with the composer's own limits and messages
 * (campaigns/actions.ts validate). `dailyCap` is the most the mailbox sends a day.
 * Returns the clean settings, or a sentence saying what to fix.
 */
export function validateSettings(input: unknown, dailyCap: number): CampaignSettings | string {
  const p = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const accountId = str(p.accountId, 64).trim();
  if (!accountId) return "Pick who it's from.";
  const dailyLimit = int(p.dailyLimit, 1, dailyCap);
  if (dailyLimit === null) return `The daily limit must be between 1 and ${dailyCap} emails.`;
  const perMinute = int(p.perMinute, 1, MAX_PER_MINUTE);
  if (perMinute === null) return `Pace must be between 1 and ${MAX_PER_MINUTE} emails a minute.`;
  const subject = oneLine(str(p.subject, MAX_SUBJECT + 1));
  const body = str(p.body, MAX_BODY + 1).trim();
  if (!subject) return "Add a subject.";
  if (!body) return "Write the message.";
  if (subject.length > MAX_SUBJECT) return "The subject is too long. Keep it under 200 characters.";
  if (body.length > MAX_BODY) return "The message is too long.";

  let followUp: CampaignSettings["followUp"] = null;
  const fu = p.followUp as Record<string, unknown> | null | undefined;
  if (fu && typeof fu === "object") {
    const days = int(fu.days, 1, 60);
    const fuSubject = oneLine(str(fu.subject, MAX_SUBJECT + 1));
    const fuBody = str(fu.body, MAX_BODY + 1).trim();
    if (days === null) return "Send the follow-up after 1 to 60 days.";
    if (!fuBody) return "Write the follow-up message, or turn the follow-up off.";
    if (fuBody.length > MAX_BODY || fuSubject.length > MAX_SUBJECT) return "The follow-up is too long.";
    const extra = Array.isArray(fu.more) ? fu.more : [];
    if (extra.length > MAX_EXTRA_FOLLOW_UPS) return `Up to ${MAX_EXTRA_FOLLOW_UPS + 1} follow-ups in all.`;
    const more: FollowUpInput[] = [];
    for (const [i, raw] of extra.entries()) {
      const step = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const n = i + 2;
      const stepDays = int(step.days, 1, 60);
      const stepSubject = oneLine(str(step.subject, MAX_SUBJECT + 1));
      const stepBody = str(step.body, MAX_BODY + 1).trim();
      if (stepDays === null) return `Send follow-up ${n} after 1 to 60 days.`;
      if (!stepBody) return `Write follow-up ${n}, or remove it.`;
      if (stepBody.length > MAX_BODY || stepSubject.length > MAX_SUBJECT) return `Follow-up ${n} is too long.`;
      more.push({ days: stepDays, subject: stepSubject, body: stepBody });
    }
    followUp = { days, subject: fuSubject, body: fuBody, more };
  }
  const out: CampaignSettings = { accountId, dailyLimit, perMinute, includeSignature: p.includeSignature !== false, subject, body, followUp };
  if (p.maxLeads !== undefined) {
    const maxLeads = p.maxLeads === null ? null : int(p.maxLeads, 1, MAX_CAMPAIGN_LEADS);
    if (p.maxLeads !== null && maxLeads === null) return `The most people to email must be between 1 and ${MAX_CAMPAIGN_LEADS}, or left empty for no maximum.`;
    out.maxLeads = maxLeads;
  }
  if (p.agentNote !== undefined) {
    const note = str(p.agentNote, MAX_AGENT_NOTE + 1).trim();
    if (note.length > MAX_AGENT_NOTE) return `Keep the instructions under ${MAX_AGENT_NOTE} characters.`;
    out.agentNote = note;
  }
  return out;
}

/** How many follow-ups a campaign sends (the sender's followUpSteps): 0 when the first has no message. */
export function followUpCount(c: { followUpAfterDays: number | null; followUpBody: string | null; moreCount: number }): number {
  return c.followUpAfterDays && (c.followUpBody ?? "").trim() ? 1 + c.moreCount : 0;
}
