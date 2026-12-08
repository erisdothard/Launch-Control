// How many queued hand-written follow-ups one sending address may send on this pass. Pure, for
// node's test runner. "Send all" on the Follow-ups page queues; the follow-up sender
// (api/automation/send-follow-ups) calls this every worker pass, so a batch goes out spread across
// the sending hours and never above the address's own daily limit (Dec 7: 89 in two minutes).

/** At most this many queued follow-ups per address per pass. */
export const QUEUED_PER_PASS = 2;

/**
 * cap: the address's limit today. sentToday: what it has already sent today. progress: how far
 * through today's sending hours we are, 0 to 1, or null outside them. Today's allowance grows in
 * step with the hours, so the day's mail is spread rather than sent at the opening bell.
 */
export function queuedAllowance(a: { cap: number; sentToday: number; progress: number | null; perPass?: number }): number {
  if (a.progress === null || !Number.isFinite(a.progress)) return 0;
  const cap = Math.max(0, Math.floor(a.cap));
  const dueByNow = Math.max(1, Math.ceil(cap * Math.min(1, Math.max(0, a.progress))));
  const left = Math.min(cap, dueByNow) - Math.max(0, a.sentToday);
  return Math.max(0, Math.min(a.perPass ?? QUEUED_PER_PASS, left));
}
