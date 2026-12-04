// What the New Campaign page keeps in the browser while it is being written, so a reload, a closed
// tab or a wrong click loses nothing (Max's original complaint, confirmed 2026-12-03: the page held
// everything in memory and only "Save for later" kept it). Pure: packs the page's state into a
// string and reads it back, checking every field, because browser storage is not to be trusted.
//
// It stays in this browser only. "Save for later" is still what puts a draft in the CRM for the
// rest of the team; sending or saving clears the browser copy.
import type { Candidate } from "@/components/compose/audience";
import type { EmailAttachment, FollowUpStep, RecipientEdit, SendWhen } from "@/components/compose/types";

export const WIZARD_DRAFT_VERSION = 1;
/** A copy older than this is not brought back: lists and addresses go stale. */
export const WIZARD_DRAFT_MAX_AGE_MS = 14 * 86_400_000;

export interface WizardDraft {
  /** The saved draft campaign being continued, or null for a new campaign. */
  draftId: string | null;
  savedAt: number;
  candidates: Candidate[];
  overrides: string[];
  skipDays: number;
  accountId: string;
  includeSignature: boolean;
  subject: string;
  body: string;
  attachments: EmailAttachment[];
  /** Per-recipient subject and message, keyed by recipient key (their address). */
  edits: Record<string, RecipientEdit>;
  dailyLimit: number;
  followUp: FollowUpStep & { enabled: boolean; more: FollowUpStep[] };
  name: string;
  when: SendWhen;
}

/** Where a campaign's browser copy lives: one for a new campaign, one per saved draft. */
export function wizardKey(draftId: string | null | undefined): string {
  return `lc:new-campaign:${draftId || "new"}`;
}

/** Whether there is anything worth keeping (or bringing back). */
export function wizardHasWork(d: Pick<WizardDraft, "candidates" | "subject" | "body" | "edits" | "attachments">): boolean {
  return d.candidates.length > 0 || Boolean(d.subject.trim()) || Boolean(d.body.trim()) || Object.keys(d.edits).length > 0 || d.attachments.length > 0;
}

export function packWizardDraft(d: WizardDraft): string {
  return JSON.stringify({ v: WIZARD_DRAFT_VERSION, ...d });
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.slice(0, max) : "");
const whole = (v: unknown, min: number, max: number, fallback: number): number => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : fallback);

function strings(v: unknown, maxKeys: number, maxLength: number): Record<string, string> {
  const out: Record<string, string> = {};
  if (!isObject(v)) return out;
  for (const [k, value] of Object.entries(v).slice(0, maxKeys)) if (typeof value === "string") out[k] = value.slice(0, maxLength);
  return out;
}

function step(v: unknown): FollowUpStep {
  const s = isObject(v) ? v : {};
  return { days: whole(s.days, 1, 60, 4), subject: text(s.subject, 200), body: text(s.body, 20_000) };
}

/**
 * A stored copy read back, or null when there is none, it is for another draft, it is too old, it
 * holds nothing, or it is not what this page wrote. Every field is checked and trimmed to the
 * composer's own limits; the save action checks everything again on the server.
 */
export function parseWizardDraft(raw: string | null | undefined, draftId: string | null, now: number): WizardDraft | null {
  if (!raw) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isObject(data) || data.v !== WIZARD_DRAFT_VERSION) return null;
  if ((data.draftId ?? null) !== (draftId ?? null)) return null;
  const savedAt = typeof data.savedAt === "number" ? data.savedAt : 0;
  if (!savedAt || now - savedAt > WIZARD_DRAFT_MAX_AGE_MS || savedAt > now + 60_000) return null;

  const candidates: Candidate[] = (Array.isArray(data.candidates) ? data.candidates : []).slice(0, 4000).flatMap((c) => {
    if (!isObject(c)) return [];
    const leadId = typeof c.leadId === "string" && /^[0-9a-f-]{36}$/i.test(c.leadId) ? c.leadId : null;
    const email = text(c.email, 320).trim().toLowerCase();
    if (!email && !leadId) return [];
    return [{ email, leadId, values: strings(c.values, 40, 500), origin: text(c.origin, 80) }];
  });
  const edits: Record<string, RecipientEdit> = {};
  if (isObject(data.edits)) {
    for (const [key, e] of Object.entries(data.edits).slice(0, 4000)) {
      if (!isObject(e)) continue;
      const edit: RecipientEdit = {};
      if (typeof e.subject === "string") edit.subject = e.subject.slice(0, 200);
      if (typeof e.body === "string") edit.body = e.body.slice(0, 20_000);
      if (edit.subject !== undefined || edit.body !== undefined) edits[key] = edit;
    }
  }
  const attachments: EmailAttachment[] = (Array.isArray(data.attachments) ? data.attachments : []).slice(0, 8).flatMap((a) =>
    isObject(a) && typeof a.name === "string" && typeof a.path === "string" ? [{ name: a.name.slice(0, 200), path: a.path.slice(0, 400), size: typeof a.size === "number" ? a.size : 0, type: text(a.type, 100) }] : []
  );
  const fu = isObject(data.followUp) ? data.followUp : {};
  const when = isObject(data.when) && data.when.mode === "schedule" ? { mode: "schedule" as const, date: text(data.when.date, 10), time: text(data.when.time, 5) } : { mode: "now" as const };

  const draft: WizardDraft = {
    draftId: draftId ?? null,
    savedAt,
    candidates,
    overrides: (Array.isArray(data.overrides) ? data.overrides : []).filter((k): k is string => typeof k === "string").slice(0, 4000),
    skipDays: whole(data.skipDays, 0, 365, 0),
    accountId: text(data.accountId, 64),
    includeSignature: data.includeSignature !== false,
    subject: text(data.subject, 200),
    body: text(data.body, 20_000),
    attachments,
    edits,
    dailyLimit: whole(data.dailyLimit, 1, 500, 20),
    followUp: { enabled: fu.enabled === true, ...step(fu), more: (Array.isArray(fu.more) ? fu.more : []).slice(0, 2).map(step) },
    name: text(data.name, 120),
    when,
  };
  return wizardHasWork(draft) ? draft : null;
}
