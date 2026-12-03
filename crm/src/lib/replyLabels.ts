// What a reply from a lead is, in plain English. The worker labels each reply
// (tools/leadgen/leadgen/replies.py); a person can change the label in one click, and the database
// function apply_reply_category (migration 20261204000001_reply_classification.sql) does what the
// label means to the lead. Pure, so client components can import it.

export const REPLY_CATEGORIES = [
  "interested",
  "more_info",
  "pricing",
  "objection",
  "referral",
  "later",
  "existing_relationship",
  "not_interested",
  "unsubscribe",
  "out_of_office",
  "auto_reply",
] as const;

export type ReplyCategory = (typeof REPLY_CATEGORIES)[number];

// Tones follow StatusBadge: steel = in play, neutral = needs a person, closed = nothing to do.
// Nothing is "hot": a label is a suggestion a person checks, not a promise of a deal.
export type ReplyTone = "steel" | "neutral" | "closed";

export interface ReplyLabelMeta {
  label: string;
  tone: ReplyTone;
  /** What choosing this label does, shown under the picker so a change is never a surprise. */
  effect: string;
}

export const REPLY_LABELS: Record<ReplyCategory, ReplyLabelMeta> = {
  interested: { label: "Interested", tone: "steel", effect: "Holds follow-ups, adds them to the pipeline and a task." },
  more_info: { label: "Wants more information", tone: "steel", effect: "Holds follow-ups, adds them to the pipeline and a task." },
  pricing: { label: "Asked about pricing", tone: "steel", effect: "Holds follow-ups, adds them to the pipeline and a task." },
  objection: { label: "Raised a concern", tone: "neutral", effect: "Holds follow-ups and adds a task." },
  referral: { label: "Pointed us to someone else", tone: "steel", effect: "Holds follow-ups, adds them to the pipeline and a task." },
  later: { label: "Interested later", tone: "neutral", effect: "Stops follow-ups until the date they gave (else three months) and adds a task for that day." },
  existing_relationship: { label: "Already works with us", tone: "neutral", effect: "Holds follow-ups, adds a task and stops cold emails to their company." },
  not_interested: { label: "Not interested", tone: "closed", effect: "Closes the lead and stops the follow-ups." },
  unsubscribe: { label: "Asked not to be contacted", tone: "closed", effect: "Marks them do not contact. Nothing more is sent." },
  out_of_office: { label: "Out of office", tone: "closed", effect: "Not a reply: follow-ups carry on, after their return date." },
  auto_reply: { label: "Automatic reply", tone: "closed", effect: "Not a reply: follow-ups carry on." },
};

export function isReplyCategory(value: unknown): value is ReplyCategory {
  return typeof value === "string" && (REPLY_CATEGORIES as readonly string[]).includes(value);
}

export function replyLabel(category: string | null | undefined): string | null {
  return isReplyCategory(category) ? REPLY_LABELS[category].label : null;
}
