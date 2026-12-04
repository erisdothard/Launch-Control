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

/**
 * Whether a queued first email is past its campaign's cap: counting the first emails already out and
 * every queued email at or before it in line (itself included), it falls beyond the maximum, so the
 * campaign will not send it unless someone raises the maximum. Rows saved together share a time and
 * the sender picks among them in no fixed order, so a tie counts as "past": holding another
 * campaign's email a little longer is safer than leaving it out for good.
 */
export function isPastCap(maxLeads: number | null | undefined, firstEmailsSent: number, queuedAtOrBefore: number): boolean {
  return firstEmailsSent + queuedAtOrBefore > maxLeadsLeft(maxLeads, 0);
}

/** Starts the reason on an email its campaign held back at its maximum (campaign_recipients.skip_reason). */
export const HELD_BACK_PREFIX = "Held back:";

/** Why an email was not sent when its campaign reached its maximum number of people. */
export function heldBackReason(maxLeads: number): string {
  return `${HELD_BACK_PREFIX} this campaign reached its maximum of ${maxLeads} ${maxLeads === 1 ? "person" : "people"}, so this email was not sent. Duplicate the campaign to email them.`;
}

export function isHeldBack(reason: string | null | undefined): boolean {
  return (reason ?? "").startsWith(HELD_BACK_PREFIX);
}

/**
 * Whether a sending campaign is done because it has emailed its maximum: the cap is reached, some
 * first emails are still queued, and none of them is mid-send. The sender then marks the queued
 * ones held back (heldBackReason) and finishes the campaign, so it stops blocking other campaigns
 * and its follow-ups carry on as for any finished campaign.
 */
export function finishedAtCap(c: { maxLeads: number | null | undefined; firstEmailsSent: number; queued: number; sending: number }): boolean {
  return c.queued > 0 && c.sending === 0 && maxLeadsLeft(c.maxLeads, c.firstEmailsSent) === 0;
}

// --- the bounce check itself -------------------------------------------------------------------------

/** Kept on a sending campaign (email_campaigns.pause_reason) while its bounces could not be counted. */
export const BOUNCE_CHECK_FAILED =
  "Not sending right now: the check for bounced addresses on this campaign could not run, so nothing goes out until it can. It is tried again every minute.";
