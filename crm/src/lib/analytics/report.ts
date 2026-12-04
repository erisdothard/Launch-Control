// The Analytics page's maths (pure). The store (lib/store/analytics.ts) reads the facts; this turns
// them into rows the page prints. Labels and definitions come from ./definitions.
//
// A value the CRM did not record is null and prints as words, never as 0.
import {
  DIMENSION_ORDER,
  FUNNEL,
  GROUP_LABELS,
  MAX_GROUP_ROWS,
  MIN_PEOPLE_FOR_PERCENT,
  MONEY,
  NOTES,
  PAGE,
  POSITIVE_RATE_EVERYONE,
  ROLES,
  type Dimension,
  type FunnelKey,
  type MoneyKey,
} from "@/lib/analytics/definitions";

// ---------------------------------------------------------------------------
// Facts in

export interface LeadFact {
  id: string;
  segment: string | null;
  contactTitle: string | null;
  qualified: boolean;
}

/** One row of the analytics_lead_outreach view: a lead we have emailed (or tried to). */
export interface OutreachFact {
  leadId: string;
  emailsSent: number;
  emailsFailed: number;
  firstCampaignId: string | null;
  firstSubject: string | null;
  replies: number;
  positiveReplies: number;
  laterReplies: number;
  unlabelledReplies: number;
  /**
   * Our first email to them came before anything they sent us, and they did not arrive through the
   * website's inquiry form: this lead was reached by outreach. False for someone who wrote to us
   * first and was answered. null or absent when the view cannot say yet (before migration
   * 20261205000041), in which case rates are counted over everyone emailed and labelled so.
   */
  weWroteFirst?: boolean | null;
}

export interface DealFact {
  leadId: string | null;
  value: number;
  stage: string;
}

export interface CostFacts {
  /** Dollars across entries that carry an amount. */
  total: number;
  pricedEntries: number;
  /** Usage rows (tokens, search calls) nobody has put a price on. */
  unpricedEntries: number;
}

export interface Facts {
  leads: LeadFact[];
  /** Qualified by the lead finder but not kept as a lead row. */
  qualifiedUnlinked: number;
  outreach: OutreachFact[];
  /** One entry per calendar event linked to a lead. */
  meetingLeadIds: string[];
  deals: DealFact[];
  /** One entry per customer; the lead it came from, when known. */
  customerLeadIds: (string | null)[];
  /** Deals that have been in Proposal; null when the database is not recording that. */
  proposals: number | null;
  /** null when there is no cost table to read. */
  costs: CostFacts | null;
  campaigns: { id: string; name: string }[];
}

// ---------------------------------------------------------------------------
// Report out

export interface FunnelRow {
  key: FunnelKey;
  label: string;
  definition: string;
  /** null = not recorded. */
  value: number | null;
  /** What to print in place of the number (set when value is null). */
  text: string;
  note: string | null;
}

export interface MoneyRow {
  key: MoneyKey;
  label: string;
  definition: string;
  text: string;
  /** False when `text` is words standing in for a number the CRM does not have. */
  known: boolean;
  note: string | null;
}

export interface GroupRow {
  key: string;
  label: string;
  sub: string | null;
  emailed: number;
  replied: number;
  positive: number;
  meetings: number;
  deals: number;
  customers: number;
  wonValue: number;
}

export interface GroupTable {
  dimension: Dimension;
  rows: GroupRow[];
  /** Rows past MAX_GROUP_ROWS. */
  more: number;
}

export interface Report {
  /** Nothing has happened yet: no qualified lead, no email, no deal, no customer. */
  empty: boolean;
  funnel: FunnelRow[];
  money: MoneyRow[];
  tables: GroupTable[];
}

// ---------------------------------------------------------------------------
// Formatting

const count = (n: number): string => n.toLocaleString("en-US");

export function formatMoney(amount: number): string {
  const cents = amount > 0 && amount < 100 && !Number.isInteger(amount);
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
}

/** part ÷ whole, or null when there is nothing to divide by. Never NaN, never above 1. */
export function share(part: number, whole: number): number | null {
  if (!(whole > 0) || !(part >= 0)) return null;
  return Math.min(1, part / whole);
}

/**
 * A rate a person can trust: "3 of 14" while the group is small, "21% (42 of 200)" once it is
 * large enough for a percentage to mean something, and null when nobody was emailed.
 */
export function formatShare(part: number, whole: number): string | null {
  const s = share(part, whole);
  if (s === null) return null;
  const counts = `${count(Math.min(part, whole))} of ${count(whole)}`;
  if (whole < MIN_PEOPLE_FOR_PERCENT) return counts;
  const pct = s * 100;
  // One decimal under 10% so 0.4% does not print as 0%.
  const shown = pct > 0 && pct < 10 ? pct.toFixed(1).replace(/\.0$/, "") : String(Math.round(pct));
  return `${shown}% (${counts})`;
}

// ---------------------------------------------------------------------------
// Grouping

export function roleOf(title: string | null | undefined): string {
  const t = (title ?? "").trim().toLowerCase();
  if (!t) return ROLES.none;
  if (/\b(owner|co-?owner|founder|co-?founder|proprietor|principal|partner)\b/.test(t)) return ROLES.owner;
  if (/\b(ceo|coo|cfo|cmo|cto|chief|president|vp|vice president|director|head of|general manager|gm)\b/.test(t)) return ROLES.senior;
  if (/\b(manager|supervisor|coordinator|lead)\b/.test(t)) return ROLES.manager;
  return ROLES.other;
}

/** "RE: Fwd:  Hello " and "hello" are the same message. */
export function normalizeSubject(subject: string | null | undefined): string {
  let s = (subject ?? "").replace(/\s+/g, " ").trim();
  for (let prev = ""; prev !== s; ) {
    prev = s;
    s = s.replace(/^(re|fw|fwd)\s*:\s*/i, "");
  }
  return s;
}

interface LeadResult {
  lead: LeadFact | null;
  outreach: OutreachFact | null;
  meetings: number;
  deals: number;
  customers: number;
  wonValue: number;
}

function resultsByLead(facts: Facts): Map<string, LeadResult> {
  const out = new Map<string, LeadResult>();
  const at = (id: string): LeadResult => {
    let r = out.get(id);
    if (!r) {
      r = { lead: null, outreach: null, meetings: 0, deals: 0, customers: 0, wonValue: 0 };
      out.set(id, r);
    }
    return r;
  };
  for (const lead of facts.leads) at(lead.id).lead = lead;
  for (const o of facts.outreach) at(o.leadId).outreach = o;
  for (const id of facts.meetingLeadIds) at(id).meetings += 1;
  for (const d of facts.deals) {
    if (!d.leadId) continue;
    const r = at(d.leadId);
    r.deals += 1;
    if (d.stage === "won") r.wonValue += d.value;
  }
  for (const id of facts.customerLeadIds) if (id) at(id).customers += 1;
  return out;
}

const emailed = (r: LeadResult): boolean => (r.outreach?.emailsSent ?? 0) > 0;
const active = (r: LeadResult): boolean => emailed(r) || r.meetings > 0 || r.deals > 0 || r.customers > 0;

/** Whether every emailed lead says who wrote first (the view has the column). Nobody emailed: yes. */
export function outreachKnown(outreach: OutreachFact[]): boolean {
  return outreach.every((o) => typeof o.weWroteFirst === "boolean");
}

/**
 * Whether a lead counts as reached by outreach: we emailed them, and we wrote first. Answering
 * someone who wrote to us first is not outreach, and counting them made every rate read lower than
 * the outreach earned. When the database cannot say who wrote first, everyone emailed counts.
 */
function reachedBy(known: boolean): (o: OutreachFact | null) => boolean {
  return (o) => Boolean(o && o.emailsSent > 0 && (!known || o.weWroteFirst === true));
}

/** Best results first: customers, won value, meetings, positive replies, replies; fewest emails breaks a tie. */
export function rankGroups(rows: GroupRow[]): GroupRow[] {
  return [...rows].sort(
    (a, b) =>
      b.customers - a.customers ||
      b.wonValue - a.wonValue ||
      b.meetings - a.meetings ||
      b.positive - a.positive ||
      b.replied - a.replied ||
      a.emailed - b.emailed ||
      a.label.localeCompare(b.label),
  );
}

function groupRows(results: LeadResult[], reached: (o: OutreachFact | null) => boolean, keyOf: (r: LeadResult) => { key: string; label: string; sub: string | null }): GroupRow[] {
  const groups = new Map<string, GroupRow>();
  for (const r of results) {
    const k = keyOf(r);
    const g = groups.get(k.key) ?? { ...k, emailed: 0, replied: 0, positive: 0, meetings: 0, deals: 0, customers: 0, wonValue: 0 };
    // Emailed, Replied and Positive count outreach only, so Positive is a share of the same people.
    const counts = reached(r.outreach);
    groups.set(k.key, {
      ...g,
      emailed: g.emailed + (counts ? 1 : 0),
      replied: g.replied + (counts && (r.outreach?.replies ?? 0) > 0 ? 1 : 0),
      positive: g.positive + (counts && (r.outreach?.positiveReplies ?? 0) > 0 ? 1 : 0),
      meetings: g.meetings + r.meetings,
      deals: g.deals + r.deals,
      customers: g.customers + r.customers,
      wonValue: g.wonValue + r.wonValue,
    });
  }
  return rankGroups([...groups.values()]);
}

function table(dimension: Dimension, rows: GroupRow[]): GroupTable {
  return { dimension, rows: rows.slice(0, MAX_GROUP_ROWS), more: Math.max(0, rows.length - MAX_GROUP_ROWS) };
}

function buildTables(facts: Facts): GroupTable[] {
  const all = [...resultsByLead(facts).values()];
  const reached = all.filter(emailed);
  const withResults = all.filter(active);
  const byOutreach = reachedBy(outreachKnown(facts.outreach));
  const groupBy = (results: LeadResult[], keyOf: (r: LeadResult) => { key: string; label: string; sub: string | null }) => groupRows(results, byOutreach, keyOf);
  const campaignName = new Map(facts.campaigns.map((c) => [c.id, c.name.trim() || GROUP_LABELS.deletedCampaign]));
  const campaignOf = (r: LeadResult) => {
    const id = r.outreach?.firstCampaignId ?? null;
    return id ? { key: id, label: campaignName.get(id) ?? GROUP_LABELS.deletedCampaign } : { key: "", label: GROUP_LABELS.noCampaign };
  };
  const rowsFor: Record<Dimension, () => GroupRow[]> = {
    campaign: () => groupBy(reached, (r) => ({ ...campaignOf(r), sub: null })),
    segment: () =>
      groupBy(withResults, (r) => {
        const segment = (r.lead?.segment ?? "").trim();
        return { key: segment.toLowerCase(), label: segment || GROUP_LABELS.noSegment, sub: null };
      }),
    message: () =>
      groupBy(reached, (r) => {
        const campaign = campaignOf(r);
        const subject = normalizeSubject(r.outreach?.firstSubject);
        return { key: `${campaign.key}|${subject.toLowerCase()}`, label: subject || GROUP_LABELS.noSubject, sub: campaign.label };
      }),
    prospect: () =>
      groupBy(withResults, (r) => {
        const role = roleOf(r.lead?.contactTitle);
        return { key: role, label: role, sub: null };
      }),
  };
  return DIMENSION_ORDER.map((d) => table(d, rowsFor[d]()));
}

// ---------------------------------------------------------------------------
// The report

function valueRow(key: "pipelineValue" | "wonValue", deals: DealFact[], kind: "open" | "won"): MoneyRow {
  const valued = deals.filter((d) => d.value > 0);
  const base = { key, ...MONEY[key] };
  if (deals.length === 0) return { ...base, text: kind === "open" ? NOTES.pipelineNone : NOTES.wonNone, known: false, note: null };
  const note = NOTES.unvalued(deals.length - valued.length, deals.length, kind);
  if (valued.length === 0) return { ...base, text: NOTES.valuesMissing, known: false, note };
  return { ...base, text: formatMoney(valued.reduce((sum, d) => sum + d.value, 0)), known: true, note };
}

function costRow(key: "costPerQualified" | "costPerCustomer", costs: CostFacts | null, per: number): MoneyRow {
  const base = { key, ...MONEY[key] };
  if (!costs || costs.pricedEntries === 0) {
    const note = costs && costs.unpricedEntries > 0 ? NOTES.costUnpricedOnly(costs.unpricedEntries) : NOTES.costNone;
    return { ...base, text: PAGE.notTracked, known: false, note };
  }
  const note = costs.unpricedEntries > 0 ? NOTES.costPartly(costs.unpricedEntries) : null;
  if (per <= 0) return { ...base, text: key === "costPerQualified" ? NOTES.costNoQualified : NOTES.costNoCustomers, known: false, note };
  return { ...base, text: formatMoney(costs.total / per), known: true, note };
}

export function buildReport(facts: Facts): Report {
  const sum = (pick: (o: OutreachFact) => number) => facts.outreach.reduce((n, o) => n + pick(o), 0);
  const people = (test: (o: OutreachFact) => boolean) => facts.outreach.filter((o) => o.emailsSent > 0 && test(o)).length;

  const qualified = facts.leads.filter((l) => l.qualified).length + Math.max(0, facts.qualifiedUnlinked);
  const emailsSent = sum((o) => o.emailsSent);
  const emailsFailed = sum((o) => o.emailsFailed);
  const peopleEmailed = people(() => true);
  const interested = people((o) => o.positiveReplies > 0);
  const later = people((o) => o.laterReplies > 0 && o.positiveReplies === 0);
  const unlabelled = sum((o) => (o.emailsSent > 0 ? o.unlabelledReplies : 0));
  const customers = facts.customerLeadIds.length;
  const open = facts.deals.filter((d) => d.stage !== "won" && d.stage !== "lost");
  const won = facts.deals.filter((d) => d.stage === "won");

  // The rate's own people: those reached by outreach (we wrote first), not everyone ever emailed.
  const known = outreachKnown(facts.outreach);
  const reached = reachedBy(known);
  const peopleReached = facts.outreach.filter(reached).length;
  const interestedReached = facts.outreach.filter((o) => reached(o) && o.positiveReplies > 0).length;
  // Meetings are counted per calendar event; say how many leads that is and how many were never emailed.
  const emailedIds = new Set(facts.outreach.filter((o) => o.emailsSent > 0).map((o) => o.leadId));
  const meetingLeads = new Set(facts.meetingLeadIds);
  const meetingLeadsNeverEmailed = [...meetingLeads].filter((id) => !emailedIds.has(id)).length;

  const values: Record<FunnelKey, { value: number | null; note: string | null }> = {
    qualified: { value: qualified, note: null },
    emails: { value: emailsSent, note: NOTES.emails(peopleEmailed, emailsFailed) },
    interested: { value: interested, note: NOTES.interested(unlabelled) },
    meetings: { value: facts.meetingLeadIds.length, note: NOTES.meetings(facts.meetingLeadIds.length, meetingLeads.size, meetingLeadsNeverEmailed) },
    opportunities: { value: facts.deals.length, note: null },
    proposals: {
      value: facts.proposals,
      note: facts.proposals === null ? NOTES.proposalsNotRecorded : customers > facts.proposals ? NOTES.proposalsBelowCustomers : null,
    },
    customers: { value: customers, note: null },
  };
  const order: FunnelKey[] = ["qualified", "emails", "interested", "meetings", "opportunities", "proposals", "customers"];
  const funnel = order.map((key): FunnelRow => {
    const { value, note } = values[key];
    return { key, ...FUNNEL[key], value, text: value === null ? PAGE.notRecorded : count(value), note };
  });

  const rate = formatShare(interestedReached, peopleReached);
  const rateNote = [NOTES.interested(unlabelled), known ? NOTES.wroteToUsFirst(peopleEmailed - peopleReached) : null].filter(Boolean).join(" ") || null;
  const money: MoneyRow[] = [
    {
      key: "positiveRate",
      ...MONEY.positiveRate,
      // Before the database can say who wrote first, the rate covers everyone emailed, and says so.
      definition: known ? MONEY.positiveRate.definition : POSITIVE_RATE_EVERYONE,
      text: rate ?? NOTES.noOneEmailed,
      known: rate !== null,
      note: rate === null ? (known ? NOTES.wroteToUsFirst(peopleEmailed - peopleReached) : null) : rateNote,
    },
    { key: "later", ...MONEY.later, text: peopleEmailed > 0 ? count(later) : NOTES.noOneEmailed, known: peopleEmailed > 0, note: null },
    valueRow("pipelineValue", open, "open"),
    valueRow("wonValue", won, "won"),
    costRow("costPerQualified", facts.costs, qualified),
    costRow("costPerCustomer", facts.costs, customers),
  ];

  return {
    empty: qualified === 0 && emailsSent === 0 && emailsFailed === 0 && facts.deals.length === 0 && customers === 0 && facts.meetingLeadIds.length === 0,
    funnel,
    money,
    tables: buildTables(facts),
  };
}
