// Who a mass email goes to. Pure, shared by the composer (live, in the browser) and the save action
// (again on the server with fresh data, so the browser is never trusted with who gets excluded).
import { completeValues, type MergeValues } from "@/lib/email/merge";
import type { LeadStatus, LeadView } from "@/lib/store/types";
import { emailDomain, normCompany, usableDomain } from "@/lib/suppression/entries";

/** The slice of a lead the composer needs: enough to pick, merge and exclude. */
export interface AudienceLead {
  id: string;
  businessName: string;
  email: string;
  contactName: string;
  title: string;
  city: string;
  state: string;
  website: string;
  phone: string;
  status: LeadStatus;
  source: string;
  doNotContact: boolean;
  /** Lead-gen put them on the call list (signals.call_list: no readable site): phone outreach only. */
  callList: boolean;
  lastContactedAt: string | null;
  /** When they last wrote to us. Optional: older loaders don't send it, and status still counts. */
  lastReplyAt?: string | null;
  views: LeadView[];
}

/** Someone added to the list, before exclusions. */
export interface Candidate {
  email: string;
  leadId: string | null;
  values: MergeValues;
  /** How they got on the list, in words: "Needs reply view", "Pasted list". */
  origin: string;
}

export type ExcludeReason = "do_not_contact" | "call_list" | "suppressed" | "missing_email" | "invalid" | "undeliverable" | "duplicate" | "queued" | "recent";

export const EXCLUDE_LABELS: Record<ExcludeReason, { title: string; why: string; overridable: boolean }> = {
  do_not_contact: { title: "Asked not to be contacted", why: "These leads are marked do not contact.", overridable: false },
  call_list: { title: "Call list: phone only", why: "These leads are on the call list, so they get a phone call, not email.", overridable: false },
  suppressed: { title: "Unsubscribed or bounced", why: "These addresses opted out or bounced before.", overridable: false },
  missing_email: { title: "No email address", why: "Add an address on their record to include them.", overridable: false },
  invalid: { title: "Address doesn't look right", why: "These can't be delivered as written.", overridable: false },
  undeliverable: {
    title: "Can't receive email",
    why: "Their domain doesn't accept email, or the address looks like a typo. Fix the address on their record to include them.",
    overridable: false,
  },
  duplicate: { title: "Already on the list", why: "Each address gets one email.", overridable: false },
  queued: {
    title: "Already has an email waiting",
    why: "Each person gets one email at a time. These already have one queued in another campaign, a follow-up still to come, or a draft waiting. They can be added once that is answered or done.",
    overridable: false,
  },
  recent: { title: "Emailed recently", why: "Skipped by your recent-contact rule. Include anyone you still want to reach.", overridable: true },
};

export interface Recipient extends Candidate {
  /** Stable id for React and overrides: the address, or lead:<id> when there is none. */
  key: string;
  excluded: ExcludeReason | null;
  /** Shown beside an exclusion: "Emailed Oct 18". */
  detail: string;
  /** Max chose to include someone the recent-contact rule left out. */
  overridden: boolean;
  /**
   * Not an exclusion, a heads-up: "Already talking to Ridge Motorsport" when this person's company
   * (same website or email domain, or the same business name) has a lead in a conversation with us.
   * A campaign's first email is cold, so the send gate will skip them when it goes.
   */
  warning?: string;
}

const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[a-z]{2,}$/i;

export function isValidEmail(value: string): boolean {
  return EMAIL.test(value.trim());
}

export function leadValues(lead: AudienceLead): MergeValues {
  return completeValues({
    full_name: lead.contactName,
    company: lead.businessName,
    email: lead.email,
    city: lead.city,
    state: lead.state,
    website: lead.website.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""),
    phone: lead.phone,
    title: lead.title,
  });
}

export function leadCandidate(lead: AudienceLead, origin: string): Candidate {
  return { email: lead.email.trim().toLowerCase(), leadId: lead.id, values: leadValues(lead), origin };
}

export interface AudienceContext {
  leadsById: Map<string, AudienceLead>;
  leadsByEmail: Map<string, AudienceLead>;
  suppressed: Set<string>;
  /** Skip anyone emailed in the last N days (0 = off). */
  skipDays: number;
  /** Keys Max included despite the recent-contact rule. */
  overrides: Set<string>;
  now: number;
  /** Address -> why it can't receive mail (lib/email/addressCheck.ts). Empty until checked. */
  undeliverable: Map<string, string>;
  /** Leads in a conversation with us, by company website/email domain and by normalised business name. */
  talking: { byDomain: Map<string, AudienceLead>; byCompany: Map<string, AudienceLead> };
  /** Address -> why it already has an email waiting elsewhere (lib/campaigns/queueConflict.ts). */
  queued: Map<string, string>;
}

/** Statuses that mean we're already in a conversation (public.send_block_reason uses the same). */
const IN_CONVERSATION: readonly LeadStatus[] = ["replied", "meeting", "proposal", "negotiation", "converted"];

export function inConversation(lead: Pick<AudienceLead, "status" | "lastReplyAt">): boolean {
  return IN_CONVERSATION.includes(lead.status) || Boolean(lead.lastReplyAt);
}

/** A lead's company keys: its own website and its email's domain (never a shared provider), and its name. */
function companyKeys(lead: { email: string; website: string; businessName: string }): { domains: string[]; company: string | null } {
  const domains = [usableDomain(lead.website), usableDomain(emailDomain(lead.email))].filter((d): d is string => Boolean(d));
  return { domains: [...new Set(domains)], company: normCompany(lead.businessName) };
}

function talkingIndex(leads: AudienceLead[]): AudienceContext["talking"] {
  const byDomain = new Map<string, AudienceLead>();
  const byCompany = new Map<string, AudienceLead>();
  for (const l of leads) {
    if (!inConversation(l)) continue;
    const { domains, company } = companyKeys(l);
    for (const d of domains) if (!byDomain.has(d)) byDomain.set(d, l);
    if (company && !byCompany.has(company)) byCompany.set(company, l);
  }
  return { byDomain, byCompany };
}

/** "Already talking to Ridge Motorsport" when this person's company is in a conversation with us; "" otherwise. */
export function pipelineWarning(email: string, lead: AudienceLead | undefined, values: MergeValues, ctx: AudienceContext): string {
  if (lead && inConversation(lead)) return `Already talking to ${lead.businessName || "them"}`;
  const { domains, company } = companyKeys({
    email,
    website: lead?.website ?? values.website ?? "",
    businessName: lead?.businessName ?? values.company ?? "",
  });
  const match = domains.map((d) => ctx.talking.byDomain.get(d)).find(Boolean) ?? (company ? ctx.talking.byCompany.get(company) : undefined);
  if (!match) return "";
  return `Already talking to ${match.businessName || match.email}`;
}

export function buildContext(
  leads: AudienceLead[],
  suppressed: Iterable<string>,
  skipDays: number,
  overrides: Iterable<string>,
  now = Date.now(),
  undeliverable: Map<string, string> = new Map(),
  queued: Map<string, string> = new Map()
): AudienceContext {
  const leadsByEmail = new Map<string, AudienceLead>();
  for (const l of leads) if (l.email.trim()) leadsByEmail.set(l.email.trim().toLowerCase(), l);
  return {
    leadsById: new Map(leads.map((l) => [l.id, l])),
    leadsByEmail,
    suppressed: new Set([...suppressed].map((e) => e.toLowerCase())),
    skipDays,
    overrides: new Set(overrides),
    now,
    undeliverable,
    talking: talkingIndex(leads),
    queued,
  };
}

const DAY_MS = 86_400_000;

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
}

/**
 * Dedupe by address and apply the exclusions. A pasted address that matches a lead is linked to
 * that lead, so their do-not-contact flag and last contact count, and their record gets the email.
 * Values typed or pasted win over the lead's own (a list may carry a better first name).
 */
export function evaluateAudience(candidates: Candidate[], ctx: AudienceContext): { included: Recipient[]; excluded: Recipient[] } {
  const included: Recipient[] = [];
  const excluded: Recipient[] = [];
  const seen = new Set<string>();

  candidates.forEach((c, index) => {
    const email = c.email.trim().toLowerCase();
    const lead = (c.leadId ? ctx.leadsById.get(c.leadId) : undefined) ?? (email ? ctx.leadsByEmail.get(email) : undefined);
    const values = lead ? { ...leadValues(lead), ...c.values } : c.values;
    const base = { ...c, email, leadId: lead?.id ?? c.leadId, values: completeValues({ ...values, email }) };
    const key = email || `lead:${c.leadId ?? `row-${index}`}`;
    const push = (excludedFor: ExcludeReason | null, detail = "", overridden = false) =>
      excludedFor
        ? excluded.push({ ...base, key, excluded: excludedFor, detail, overridden })
        : included.push({ ...base, key, excluded: null, detail, overridden, warning: pipelineWarning(email, lead, base.values, ctx) });

    if (!email) {
      push("missing_email", lead ? lead.businessName : "");
      return;
    }
    if (seen.has(email)) {
      // Only the first copy counts; later ones are listed once so Max knows they were merged.
      if (!excluded.some((r) => r.key === key && r.excluded === "duplicate")) push("duplicate", c.origin);
      return;
    }
    seen.add(email);
    if (!isValidEmail(email)) push("invalid");
    else if (lead?.doNotContact) push("do_not_contact");
    else if (lead?.callList) push("call_list");
    else if (ctx.suppressed.has(email)) push("suppressed");
    // Before the recent-contact rule, so "Include anyway" can never put a dead address back on.
    else if (ctx.undeliverable.has(email)) push("undeliverable", ctx.undeliverable.get(email));
    // One email at a time, across every campaign and the Inbox's drafts. Never overridable.
    else if (ctx.queued.has(email)) push("queued", ctx.queued.get(email));
    else if (
      ctx.skipDays > 0 &&
      lead?.lastContactedAt &&
      ctx.now - new Date(lead.lastContactedAt).getTime() < ctx.skipDays * DAY_MS
    ) {
      const detail = `Emailed ${shortDate(lead.lastContactedAt)}`;
      if (ctx.overrides.has(key)) push(null, detail, true);
      else push("recent", detail);
    } else push(null);
  });
  return { included, excluded };
}

/** Display name for a recipient row: the person, else the company, else the address. */
export function recipientName(r: { values: MergeValues; email: string }): string {
  return r.values.full_name || r.values.company || r.email;
}

export function initials(name: string): string {
  const parts = name.replace(/[^a-zA-Z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}
