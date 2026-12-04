// Checks the campaign sender makes on its own, whatever wrote the email (Max's Nov 25 list, section
// 9: "safeguards that operate independently of the AI generating the content"). Pure, no imports:
// send-campaigns/route.ts runs them right before a send and node's test runner loads them directly.
// Every answer is a plain sentence a person can act on.

// --- approved? -----------------------------------------------------------------------------------

/** A batch the AI wrote: email_campaigns.created_by starts with "agent:". */
export function isAgentCampaign(createdBy: string | null | undefined): boolean {
  return (createdBy ?? "").startsWith("agent:");
}

export const NOT_APPROVED = "Not approved: the AI wrote this email and nobody approved it, so it was not sent. Add them to a new draft and approve it there.";

/**
 * Why this queued email may not go for lack of approval, or null. Only emails on a batch the AI
 * wrote need a person's approval stamp; a campaign a person wrote and sent is their own approval.
 */
export function approvalBlock(createdBy: string | null | undefined, approvedAt: string | null | undefined): string | null {
  if (!isAgentCampaign(createdBy)) return null;
  return approvedAt ? null : NOT_APPROVED;
}

// --- bounce rate ------------------------------------------------------------------------------------

/** A campaign is judged once this many of its emails have gone out or bounced. */
export const BOUNCE_MIN_JUDGED = 10;
/** One bounce is a typo; it takes at least this many new ones to stop a campaign. */
export const BOUNCE_MIN_NEW = 2;
/** More than this share bouncing means the list is bad, and sending on would hurt the mailbox. */
export const BOUNCE_PAUSE_RATE = 0.05;

export interface BounceCounts {
  /** First emails that went out. */
  sent: number;
  /** Addresses that bounced: refused on the spot, or reported dead after sending. */
  bounced: number;
  /** Bounces a person has already seen (the count when they last resumed it). */
  acknowledged: number;
}

/**
 * Why a campaign should stop because too many of its emails bounced, or null. Fires on the rate,
 * not on what the mail server said about one send. After a person resumes, only new bounces count.
 */
export function bouncePause(c: BounceCounts): string | null {
  const judged = c.sent + c.bounced;
  if (judged < BOUNCE_MIN_JUDGED) return null;
  if (c.bounced - c.acknowledged < BOUNCE_MIN_NEW) return null;
  if (c.bounced / judged <= BOUNCE_PAUSE_RATE) return null;
  const percent = Math.round((c.bounced / judged) * 100);
  return `Too many emails bounced: ${c.bounced} of ${judged} (${percent}%) could not be delivered. Check the addresses on this list before you resume.`;
}

/** The sender's bounce pause, recognised from the stored reason. */
export function isBouncePause(reason: string | null | undefined): boolean {
  return /^Too many emails bounced/.test(reason ?? "");
}

// --- maximum number of leads -------------------------------------------------------------------------

/**
 * How many more first emails a campaign may send under its own cap (email_campaigns.max_leads);
 * Infinity when it has none. Follow-ups to people already emailed are not counted.
 */
export function maxLeadsLeft(maxLeads: number | null | undefined, firstEmailsSent: number): number {
  if (typeof maxLeads !== "number" || !Number.isInteger(maxLeads) || maxLeads < 1) return Infinity;
  return Math.max(0, maxLeads - firstEmailsSent);
}
