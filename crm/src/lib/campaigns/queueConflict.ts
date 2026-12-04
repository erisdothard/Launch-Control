// One address never has two unanswered emails waiting (Max's Nov 25 list, section 9: "Is there
// already an unanswered email scheduled for this person?"). Pure, no imports: the composer shows the
// answer when a list is built, the hand-off leaves those people out, and the sender asks again
// right before each first email. Looks across every campaign and the Inbox's waiting drafts.

/** Another campaign row for the same address, with what its campaign is doing. */
export interface QueuedRow {
  recipientId: string;
  campaignId: string;
  campaignName: string;
  /** draft | scheduled | sending | paused | sent | cancelled */
  campaignStatus: string;
  campaignStartedAt: string | null;
  campaignCreatedAt: string;
  /** pending | sent | failed | skipped | cancelled */
  status: string;
  sentAt: string | null;
  repliedAt: string | null;
  /** 1 = first email only so far; each follow-up sent adds one. */
  step: number;
  /** How many follow-ups that campaign sends (0: none). */
  followUps: number;
  createdAt: string;
}

/** The email being checked. recipientId and campaignId are null for someone not saved yet. */
export interface QueueSubject {
  recipientId: string | null;
  campaignId: string | null;
  campaignStartedAt?: string | null;
  campaignCreatedAt?: string | null;
  createdAt?: string | null;
}

export interface QueueOptions {
  /** A draft waiting in the Inbox for this address (a reply or a follow-up someone has to send). */
  inboxDraft?: boolean;
  /**
   * Count emails sitting in other draft batches too. True when building or approving a list (a
   * person can still choose); false in the sender, where a draft is not queued yet.
   */
  includeDrafts?: boolean;
}

const QUEUED = new Set(["scheduled", "sending", "paused"]);
const name = (row: QueuedRow, kind = "campaign") => (row.campaignName.trim() ? `the ${kind} "${row.campaignName.trim()}"` : `another ${kind}`);

/** Orders two queued emails: the campaign that started first, then the older campaign, then the older row. */
function sortKey(startedAt: string | null | undefined, campaignCreatedAt: string | null | undefined, createdAt: string | null | undefined, id: string | null): string {
  return [startedAt || "9999", campaignCreatedAt || "9999", createdAt || "9999", id ?? "~"].join("|");
}

/**
 * Why this email must wait, in a sentence, or null when the address has nothing else waiting.
 * `rows` are every other campaign row for the same address (any campaign, any state).
 *
 * Two queued first emails: the one in the campaign that started first keeps its place and the other
 * is the conflict, so exactly one of them goes.
 */
export function queueConflict(subject: QueueSubject, rows: QueuedRow[], options: QueueOptions = {}): string | null {
  const mine = sortKey(subject.campaignStartedAt, subject.campaignCreatedAt, subject.createdAt, subject.recipientId);
  for (const row of rows) {
    if (subject.recipientId && row.recipientId === subject.recipientId) continue;
    const sameCampaign = Boolean(subject.campaignId) && row.campaignId === subject.campaignId;

    // Emailed by another campaign, no answer yet, and that campaign's follow-up is still to come.
    if (!sameCampaign && row.status === "sent" && !row.repliedAt && row.followUps > 0 && row.step <= row.followUps && ["sending", "sent", "paused", "scheduled"].includes(row.campaignStatus)) {
      return `Already has an unanswered email from ${name(row)}, and its follow-up is still to come`;
    }
    if (row.status !== "pending" || row.sentAt) continue;
    if (QUEUED.has(row.campaignStatus)) {
      // A saved email only gives way to one that is ahead of it; a new one gives way to anything queued.
      const ahead = !subject.recipientId || sortKey(row.campaignStartedAt, row.campaignCreatedAt, row.createdAt, row.recipientId) < mine;
      if (ahead) return sameCampaign ? "On this list twice: the other copy goes" : `Already queued in ${name(row)}`;
    } else if (row.campaignStatus === "draft" && options.includeDrafts && !sameCampaign) {
      return `Also in ${name(row, "draft")}, waiting for approval`;
    }
  }
  if (options.inboxDraft) return "A draft to them is already waiting in the Inbox";
  return null;
}

/** The skip reason stored on a recipient the sender held back. */
export function queueSkipReason(conflict: string): string {
  return `One email at a time: ${conflict.charAt(0).toLowerCase()}${conflict.slice(1)}.`;
}
