// A campaign's follow-up steps as the sender reads them. Pure, no app imports: the sender, the
// "one email at a time" check and the campaign page must all count the same steps, or an address
// reads as "follow-up still to come" for a step the sender will never send.
import type { FollowUpStep } from "@/components/compose/types";

/** The most follow-ups after the first (email_campaigns.more_follow_ups). */
const MAX_MORE = 2;

/** email_campaigns.more_follow_ups as typed steps; anything blank or malformed is dropped. */
export function toFollowUpSteps(value: unknown): FollowUpStep[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null))
    .filter((v): v is Record<string, unknown> => Boolean(v && Number.isInteger(v.days) && typeof v.body === "string" && (v.body as string).trim()))
    .map((v) => ({ days: v.days as number, subject: typeof v.subject === "string" ? v.subject : "", body: v.body as string }))
    .slice(0, MAX_MORE);
}

/**
 * How many follow-ups a campaign row sends: 0 when the first has no wait or no message, otherwise
 * the first plus every usable step in more_follow_ups. The same count the sender works from.
 */
export function followUpStepCount(c: { follow_up_after_days: number | null; follow_up_body: string | null; more_follow_ups?: unknown }): number {
  if (!c.follow_up_after_days || !(c.follow_up_body ?? "").trim()) return 0;
  return 1 + toFollowUpSteps(c.more_follow_ups).length;
}
