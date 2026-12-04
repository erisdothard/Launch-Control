// Every word the Analytics page shows, and the definition behind each number (Max's list of
// 2026-11-25, section 14). Pure: safe in client components and node's test runner.
//
// The rule for this page: a number is only shown when the CRM actually recorded it. Anything it
// did not record says so in words ("Not tracked", "Not recorded") and never shows as 0.

/** Reply labels that count as a positive reply. The database view analytics_lead_outreach
 *  (supabase/migrations/20261205000001_analytics_capture.sql) carries the same list; the node test
 *  compares them. "later" is deliberately not here: it is counted on its own. */
export const POSITIVE_REPLY_CATEGORIES = ["interested", "pricing", "more_info"] as const;
export const LATER_REPLY_CATEGORY = "later";

/** Below this many people emailed, a percentage says more than the data knows: show "3 of 14". */
export const MIN_PEOPLE_FOR_PERCENT = 20;

/** Most rows a "results by" table lists before it says how many more there are. */
export const MAX_GROUP_ROWS = 10;

export const PAGE = {
  title: "Analytics",
  subtitle: "What the outreach is producing, from the first email to a signed customer. Every number says how it is counted.",
  funnelHeading: "From lead to customer",
  funnelLede: "Counted across everything in the CRM. Automatic replies never count as replies.",
  moneyHeading: "Rates, value and cost",
  resultsHeading: "What is producing results",
  resultsLede:
    "Ranked by customers and meetings, not by how many emails went out. Emailed, Replied and Positive count the people we wrote to first; someone who wrote to us first and got an answer is left out of those three.",
  empty: "No emails have gone out yet, so there is nothing to measure. The numbers fill in as leads are found and emailed.",
  needsSetup: "Analytics needs a database update that has not been applied yet. Nothing is wrong with your data; the numbers appear once the update is in.",
  failed: "The numbers couldn't be read just now. Reload the page to try again.",
  notTracked: "Not tracked",
  notRecorded: "Not recorded",
  none: "None",
  noEmails: "No emails",
  tabsLabel: "Group the results",
} as const;

export type FunnelKey = "qualified" | "emails" | "interested" | "meetings" | "opportunities" | "proposals" | "customers";

export const FUNNEL: Record<FunnelKey, { label: string; definition: string }> = {
  qualified: {
    label: "Qualified leads",
    definition: "Businesses the lead finder judged a fit. Leads found before it kept a verdict count when their site was read, an email was found and they scored 55 or more.",
  },
  emails: {
    label: "Emails sent, not bounced",
    definition:
      "Every email to a lead that left the mailbox and has not come back as failed: campaign emails, follow-ups and replies written by hand alike. Mail servers send no delivery receipt, so this is not proof an email reached an inbox.",
  },
  interested: {
    label: "Interested prospects",
    definition: "People whose reply was labelled interested, asked about pricing, or wanted more information, whether we wrote to them first or they wrote to us.",
  },
  meetings: {
    label: "Meetings booked",
    definition:
      "Calendar events linked to a lead, counted one per meeting: two meetings with the same lead count as two. A lead who was never emailed (a referral, a phone call) counts as well.",
  },
  opportunities: {
    label: "Opportunities created",
    definition: "Deals opened in the pipeline, by hand or from an interested reply.",
  },
  proposals: {
    label: "Proposals sent (since recording began)",
    definition: "Deals that have been in the Proposal stage. Recorded from when this page was switched on; a deal that had already moved past Proposal by then is not counted.",
  },
  customers: {
    label: "Customers acquired (all, including before proposals were recorded)",
    definition:
      "Every record on the Customers page. A customer whose deal was won before proposals were recorded, or who was added by hand, has no proposal counted above, so this number can be higher than Proposals sent.",
  },
};

/**
 * The positive reply rate's definition while the database cannot yet say who wrote first (before
 * migration 20261205000041): the rate then covers everyone emailed, and must say so.
 */
export const POSITIVE_RATE_EVERYONE =
  "Of everyone emailed, the share whose reply was labelled interested, pricing or more information. This still includes people who wrote to us first and got an answer, so it reads lower than the outreach alone would.";

export type MoneyKey = "positiveRate" | "later" | "pipelineValue" | "wonValue" | "costPerQualified" | "costPerCustomer";

export const MONEY: Record<MoneyKey, { label: string; definition: string }> = {
  positiveRate: {
    label: "Positive reply rate",
    definition:
      "Of the people we wrote to first (a campaign, or a first email written by hand), the share whose reply was labelled interested, pricing or more information. Someone who wrote to us first, by email or through the website form, is left out: answering them is not outreach.",
  },
  later: {
    label: "Said “later”",
    definition: "People who replied that the timing is wrong. Kept apart from positive replies.",
  },
  pipelineValue: {
    label: "Pipeline value",
    definition: "The values typed on deals that are still open. A deal opened from a reply starts with no value.",
  },
  wonValue: {
    label: "Won deal value",
    definition: "The values typed on deals marked won. This is not money received: the CRM keeps no invoices or payments.",
  },
  costPerQualified: {
    label: "Cost per qualified lead",
    definition: "Costs entered, divided by qualified leads.",
  },
  costPerCustomer: {
    label: "Cost per customer",
    definition: "Costs entered, divided by customers acquired.",
  },
};

export type Dimension = "campaign" | "segment" | "message" | "prospect";

export const DIMENSIONS: Record<Dimension, { label: string; first: string; definition: string; empty: string }> = {
  campaign: {
    label: "By campaign",
    first: "Campaign",
    definition: "A lead counts under the first campaign that emailed them.",
    empty: "No emails have gone out yet.",
  },
  segment: {
    label: "By industry",
    first: "Industry",
    definition: "The segment on the lead. The CRM has no separate industry field yet.",
    empty: "No lead has been emailed, met or opened as a deal yet.",
  },
  message: {
    label: "By message",
    first: "First email",
    definition: "Grouped by the subject of the first email a lead received, within its campaign. Emails written one by one each have their own subject, so they rarely group.",
    empty: "No emails have gone out yet.",
  },
  prospect: {
    label: "By type of prospect",
    first: "Their role",
    definition: "Grouped by the contact's job title.",
    empty: "No lead has been emailed, met or opened as a deal yet.",
  },
};

export const DIMENSION_ORDER: Dimension[] = ["campaign", "segment", "message", "prospect"];

export const COLUMNS = {
  emailed: "Emailed",
  replied: "Replied",
  positive: "Positive",
  meetings: "Meetings",
  deals: "Deals",
  customers: "Customers",
  won: "Won value",
} as const;

export const GROUP_LABELS = {
  noCampaign: "Emails sent one at a time",
  deletedCampaign: "A campaign that was deleted",
  noSegment: "No segment recorded",
  noSubject: "(no subject)",
} as const;

export const ROLES = {
  owner: "Owners and founders",
  senior: "Senior leaders",
  manager: "Managers",
  other: "Other roles",
  none: "No title recorded",
} as const;

const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** The small print under a number. Each returns null when there is nothing worth saying. */
export const NOTES = {
  emails: (people: number, failed: number): string | null => {
    const parts = [people > 0 ? `to ${plural(people, "person", "people")}` : null, failed > 0 ? `${failed.toLocaleString("en-US")} more failed or bounced` : null];
    return parts.filter(Boolean).join(" · ") || null;
  },
  interested: (unlabelled: number): string | null =>
    unlabelled > 0 ? `${plural(unlabelled, "reply has", "replies have")} no label yet, so this may be low` : null,
  /** Meetings are events: say how many leads they were with, and how many of those were never emailed. */
  meetings: (events: number, leads: number, neverEmailed: number): string | null => {
    const parts = [
      leads > 0 && events !== leads ? `with ${plural(leads, "lead", "leads")}` : null,
      neverEmailed > 0 ? `${plural(neverEmailed, "lead here was", "leads here were")} never emailed` : null,
    ];
    return parts.filter(Boolean).join(" · ") || null;
  },
  /** People emailed who are not in the positive reply rate. */
  wroteToUsFirst: (people: number): string | null =>
    people > 0 ? `${plural(people, "person who wrote to us first is", "people who wrote to us first are")} not counted here.` : null,
  proposalsNotRecorded: "The database is not recording deal stages yet.",
  proposalsBelowCustomers: "Lower than Customers acquired because customers won before proposals were recorded have no proposal on record.",
  pipelineNone: "No open deals",
  wonNone: "No deals won yet",
  valuesMissing: "No values entered",
  unvalued: (missing: number, total: number, kind: "open" | "won"): string | null =>
    missing > 0 ? `${missing.toLocaleString("en-US")} of ${plural(total, `${kind} deal`, `${kind} deals`)} ${missing === 1 ? "has" : "have"} no value typed in, so this understates` : null,
  noOneEmailed: "No one emailed yet",
  costNone: "No costs have been entered.",
  costUnpricedOnly: (entries: number): string => `${plural(entries, "usage entry is", "usage entries are")} logged without a price.`,
  costPartly: (entries: number): string => `${plural(entries, "usage entry has", "usage entries have")} no price yet, so the real figure is higher.`,
  costNoQualified: "No qualified leads yet",
  costNoCustomers: "No customers yet",
  moreRows: (n: number): string => `${plural(n, "more row", "more rows")} with fewer results not shown.`,
} as const;
