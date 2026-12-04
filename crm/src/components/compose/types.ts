// Shapes the composer shares with its server actions and pages. Types and constants only, so client
// components can import this without pulling server code into the browser bundle.
import type { EmailAttachment } from "@/lib/email/attachments";
import type { Candidate } from "./audience";

export type { EmailAttachment };

export interface ComposerAccount {
  id: string;
  address: string;
  displayName: string;
  provider: string;
  signatureName: string;
  signatureTitle: string;
  signaturePhone: string;
  signatureLines: string;
  /** "active", or "needs_reconnect" while Outlook wants a fresh sign-in. */
  status: string;
  mailbox: string | null;
}

export interface ComposerTemplate {
  id: string;
  name: string;
  subject: string;
  bodyText: string;
}

export interface RecipientEdit {
  subject?: string;
  body?: string;
}

/** One follow-up: sent `days` after the email before it, to anyone who hasn't replied. */
export interface FollowUpStep {
  days: number;
  subject: string;
  body: string;
}

/** The first follow-up, and up to MAX_EXTRA_FOLLOW_UPS more after it. */
export interface FollowUpSettings extends FollowUpStep {
  more: FollowUpStep[];
}

export const MAX_EXTRA_FOLLOW_UPS = 2;

export type SendWhen = { mode: "now" } | { mode: "schedule"; date: string; time: string };

/** Everything the composer holds, as sent to the save action. The server re-checks all of it. */
export interface CampaignPayload {
  /** Set when continuing a saved draft: saving updates it instead of making a new one. */
  draftId: string | null;
  name: string;
  accountId: string;
  /** The "Add signature" switch: sign every email with the sender's signature. */
  includeSignature: boolean;
  subject: string;
  body: string;
  attachments: EmailAttachment[];
  candidates: Candidate[];
  /** Recipient keys included despite the recent-contact rule. */
  overrides: string[];
  /** Per-recipient subject/body, keyed by recipient key (their address). */
  edits: Record<string, RecipientEdit>;
  skipContactedDays: number;
  when: SendWhen;
  perMinute: number;
  dailyLimit: number;
  followUp: FollowUpSettings | null;
  /** Max's follow-up reminder for each lead emailed: days out, null for none, undefined when not picked. */
  reminderDays?: number | null;
  /** "Duplicate as new": the campaign this was copied from, so its own leave-out list comes along. */
  copiedFromId?: string | null;
}

/** What the composer opens with: leads picked on the Leads page, or a campaign to copy or continue. */
export interface ComposerPrefill {
  draftId: string | null;
  name: string;
  accountId: string | null;
  includeSignature: boolean;
  subject: string;
  body: string;
  attachments: EmailAttachment[];
  candidates: Candidate[];
  edits: Record<string, RecipientEdit>;
  skipContactedDays: number;
  perMinute: number;
  dailyLimit: number;
  followUp: FollowUpSettings | null;
  /** The reminder a copied or continued campaign had; undefined when there is none to copy. */
  reminderDays?: number | null;
  /** Where the prefill came from, in words, shown above step 1. */
  note: string;
  /** The campaign being duplicated (never set when continuing a draft). */
  copiedFromId?: string | null;
}

/**
 * The follow-up reminder Max picks when sending a campaign (Eris, 2026-11-17: "Max needs to set a
 * follow date when creating campaigns"). Value is days out; null means no reminder.
 */
export const REMINDER_CHOICES: { days: number | null; label: string }[] = [
  { days: 7, label: "In 1 week" },
  { days: 3, label: "In 3 days" },
  { days: 14, label: "In 2 weeks" },
  { days: null, label: "No reminder" },
];

export const DEFAULT_PER_MINUTE = 10;
export const MAX_PER_MINUTE = 30;
/** First emails plus follow-ups a campaign sends per weekday, spread across business hours. */
export const DEFAULT_DAILY_LIMIT = 20;
export const DAILY_LIMITS = [10, 20, 30, 50, 100];
export const MAX_DAILY_LIMIT = 500;
export const MAX_RECIPIENTS = 2000;
// One set of limits for every composer: src/lib/email/attachments.ts.
export { ATTACHMENT_BUCKET, MAX_FILE_BYTES as MAX_ATTACHMENT_BYTES, MAX_FILE_MB, MAX_TOTAL_ATTACHMENT_BYTES, MAX_TOTAL_MB } from "@/lib/email/attachments";
export const MAX_ATTACHMENTS = 8;
/** Lists longer than this travel from the Leads page by sessionStorage, not the URL. */
export const URL_LEAD_LIMIT = 40;
export const HANDOFF_KEY = "lc:mass-email-leads";

export const CAMPAIGN_STATUS_LABEL: Record<string, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  sending: "Sending",
  paused: "Paused",
  sent: "Sent",
  cancelled: "Cancelled",
};
