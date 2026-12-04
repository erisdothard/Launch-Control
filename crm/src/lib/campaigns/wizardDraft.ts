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

/** The most people a copy brings back; a longer stored list is cut here, and the page says so. */
export const WIZARD_MAX_CANDIDATES = 4000;
/** Where this browser notes which pieces of work were sent or saved, for its other tabs. */
export const WIZARD_DONE_KEY = "lc:new-campaign:done";
const MAX_DONE_IDS = 50;

export interface WizardDraft {
  /** The saved draft campaign being continued, or null for a new campaign. */
  draftId: string | null;
  /**
   * This piece of work's own id, given when the page starts it and carried by every copy of it. A
   * tab that brings a copy back takes the same id. When the work is sent or saved the id is marked
   * done (WIZARD_DONE_KEY), and no tab still holding that work writes it back.
   */
  workId?: string;
  /** Set only on a copy read back: how many people the stored list had beyond the limit. */
  candidatesCut?: number;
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
  // candidatesCut describes one read, not the work: it is never stored.
  return JSON.stringify({ v: WIZARD_DRAFT_VERSION, ...d, candidatesCut: undefined });
}

// --- one piece of work, several tabs ------------------------------------------------------------------
//
// Two tabs can hold the same work (the second brought back the first one's copy). When one of them
// sends it, the stored copy is removed; without more, the other tab's next keystroke wrote the
// whole list back and the next New Campaign offered to restore a list that had already gone out.

/** The part of browser storage this needs (window.localStorage, or a stand-in in tests). */
export interface WizardStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function newWorkId(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Work ids marked done, newest last, with anything stale or malformed dropped. */
function doneIds(raw: string | null | undefined, now: number): [string, number][] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  return data
    .filter((e): e is [string, number] => Array.isArray(e) && typeof e[0] === "string" && e[0].length > 0 && e[0].length <= 64 && typeof e[1] === "number")
    .filter(([, at]) => now - at <= WIZARD_DRAFT_MAX_AGE_MS)
    .slice(-MAX_DONE_IDS);
}

/** Whether this piece of work was already sent or saved (in this tab or another one). */
export function wizardIsDone(raw: string | null | undefined, workId: string | null | undefined, now: number): boolean {
  return Boolean(workId) && doneIds(raw, now).some(([id]) => id === workId);
}

/** The done list with this piece of work added. */
export function markWizardDone(raw: string | null | undefined, workId: string, now: number): string {
  return JSON.stringify([...doneIds(raw, now).filter(([id]) => id !== workId), [workId, now]].slice(-MAX_DONE_IDS));
}

/**
 * Keeps the page's work in the browser. "done": this work was sent or saved from another tab, so
 * nothing is written (writing it would offer an already-sent list again) and the page should stop
 * keeping it. "kept": stored, or nothing worth storing. Throws when storage is blocked or full.
 */
export function keepWizardCopy(store: WizardStore, key: string, copy: WizardDraft, now: number): "kept" | "done" {
  if (wizardIsDone(store.getItem(WIZARD_DONE_KEY), copy.workId, now)) return "done";
  if (wizardHasWork(copy)) store.setItem(key, packWizardDraft(copy));
  else store.removeItem(key);
  return "kept";
}

/** The work was sent or saved: mark it done for every tab, then drop the stored copy. */
export function finishWizardCopy(store: WizardStore, key: string, workId: string, now: number): void {
  store.setItem(WIZARD_DONE_KEY, markWizardDone(store.getItem(WIZARD_DONE_KEY), workId, now));
  store.removeItem(key);
}

/** The stored copy to bring back, or null: also when the work it holds was already sent or saved. */
export function readWizardCopy(store: WizardStore, key: string, draftId: string | null, now: number): WizardDraft | null {
  const saved = parseWizardDraft(store.getItem(key), draftId, now);
  if (!saved) return null;
  if (wizardIsDone(store.getItem(WIZARD_DONE_KEY), saved.workId, now)) {
    store.removeItem(key);
    return null;
  }
  return saved;
}

// --- bringing a list back -----------------------------------------------------------------------------

/**
 * "Include anyway" choices that no longer stand: the person was emailed again after the copy was
 * kept, so the choice was made about an older email. Returns the keys to drop; the recent-contact
 * rule then sets those people aside again and the person can decide afresh.
 */
export function staleOverrides(
  overrides: readonly string[],
  candidates: readonly Candidate[],
  leads: readonly { id: string; email: string; lastContactedAt: string | null }[],
  savedAt: number
): string[] {
  const byId = new Map(leads.map((l) => [l.id, l]));
  const byEmail = new Map(leads.filter((l) => l.email.trim()).map((l) => [l.email.trim().toLowerCase(), l]));
  const contactedSince = new Set<string>();
  for (const c of candidates) {
    const email = c.email.trim().toLowerCase();
    const lead = (c.leadId ? byId.get(c.leadId) : undefined) ?? (email ? byEmail.get(email) : undefined);
    if (lead?.lastContactedAt && Date.parse(lead.lastContactedAt) > savedAt) contactedSince.add(email || `lead:${c.leadId}`);
  }
  return overrides.filter((key) => contactedSince.has(key));
}

const n = (count: number, one: string, many: string) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/**
 * What to tell someone about a list that was brought back, or "" when there is nothing to say:
 * that it was cut at the size limit, that it was checked again against today's records, and that
 * an earlier "include anyway" no longer applies.
 */
export function restoredListNote(r: { cut: number; setAside: number; overridesDropped: number }): string {
  const parts: string[] = [];
  if (r.cut > 0) parts.push(`The list you had was longer than this page can bring back: the last ${n(r.cut, "person is", "people are")} missing. Add them again before you send.`);
  if (r.setAside > 0) parts.push(`The list was checked again just now: ${n(r.setAside, "person", "people")} can't be emailed as things stand today (for example unsubscribed, emailed since, or with an email already waiting) and ${r.setAside === 1 ? "is" : "are"} set aside below.`);
  if (r.overridesDropped > 0) parts.push(`${n(r.overridesDropped, "person", "people")} you had chosen to include anyway ${r.overridesDropped === 1 ? "has" : "have"} been emailed since, so that choice was cleared.`);
  return parts.join(" ");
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

  const stored: unknown[] = Array.isArray(data.candidates) ? data.candidates : [];
  const candidates: Candidate[] = stored.slice(0, WIZARD_MAX_CANDIDATES).flatMap((c) => {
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
    workId: /^[\w-]{1,64}$/.test(text(data.workId, 65)) ? text(data.workId, 64) : "",
    // Never cut silently: the page tells the person how many did not come back.
    candidatesCut: Math.max(0, stored.length - WIZARD_MAX_CANDIDATES),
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
