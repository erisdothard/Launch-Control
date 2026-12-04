// How much campaign mail one sending address may send in a team day. Pure, for node's test runner.
// The numbers live on the address itself (email_accounts.daily_cap and the ramp_* columns, migration
// 20261205000011) and are edited in Settings; this file is the one place that turns them into
// "today's limit", for the sender (send-campaigns/route.ts) and for every screen that shows it.

/** Every address starts here: the limit the sender used before it became a setting. */
export const DEFAULT_MAILBOX_DAILY_CAP = 40;
export const MAX_MAILBOX_DAILY_CAP = 2000;

export interface MailboxLimits {
  /** The most campaign email (first emails plus campaign follow-ups) in a team day. */
  dailyCap: number;
  /** Gradual increase. Off unless all four are set. */
  rampStart: number | null;
  rampStep: number | null;
  rampEveryDays: number | null;
  /** The team day the increase starts counting from, YYYY-MM-DD. */
  rampStartedOn: string | null;
}

export const DEFAULT_MAILBOX_LIMITS: MailboxLimits = { dailyCap: DEFAULT_MAILBOX_DAILY_CAP, rampStart: null, rampStep: null, rampEveryDays: null, rampStartedOn: null };

function int(value: unknown, min: number, max: number): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : null;
}

/**
 * An email_accounts row as limits. A missing or impossible number falls back to the default limit
 * and no ramp, never to "no limit": the row may come from a database the migration hasn't reached.
 */
export function mailboxLimits(row: Record<string, unknown> | null | undefined): MailboxLimits {
  const r = row ?? {};
  const day = typeof r.ramp_started_on === "string" && /^\d{4}-\d{2}-\d{2}/.test(r.ramp_started_on) ? r.ramp_started_on.slice(0, 10) : null;
  return {
    dailyCap: int(r.daily_cap, 1, MAX_MAILBOX_DAILY_CAP) ?? DEFAULT_MAILBOX_DAILY_CAP,
    rampStart: int(r.ramp_start, 1, MAX_MAILBOX_DAILY_CAP),
    rampStep: int(r.ramp_step, 1, 500),
    rampEveryDays: int(r.ramp_every_days, 1, 90),
    rampStartedOn: day,
  };
}

/** Whether the gradual increase is switched on: all four of its numbers are set. */
export function rampOn(l: MailboxLimits): boolean {
  return l.rampStart !== null && l.rampStep !== null && l.rampEveryDays !== null && l.rampStartedOn !== null;
}

const DAY_MS = 86_400_000;

/**
 * The address's limit on `today` (the team's day, YYYY-MM-DD). With the increase off it is dailyCap.
 * With it on: rampStart on the start day, plus rampStep after every rampEveryDays days, never above
 * dailyCap. A start day still in the future counts as the start day.
 */
export function capForDay(l: MailboxLimits, today: string): number {
  if (!rampOn(l)) return l.dailyCap;
  const days = Math.floor((Date.parse(`${today.slice(0, 10)}T00:00:00Z`) - Date.parse(`${l.rampStartedOn}T00:00:00Z`)) / DAY_MS);
  if (!Number.isFinite(days)) return Math.min(l.dailyCap, l.rampStart!);
  const steps = Math.max(0, Math.floor(days / l.rampEveryDays!));
  return Math.max(1, Math.min(l.dailyCap, l.rampStart! + steps * l.rampStep!));
}

/** One sentence on where the address's limit stands today. */
export function capWords(l: MailboxLimits, today: string): string {
  const now = capForDay(l, today);
  if (!rampOn(l)) return `Up to ${now} campaign emails a day.`;
  if (now >= l.dailyCap) return `Up to ${now} campaign emails a day. The gradual increase has reached its top.`;
  return `Up to ${now} campaign emails today, rising by ${l.rampStep} every ${l.rampEveryDays === 1 ? "day" : `${l.rampEveryDays} days`} until it reaches ${l.dailyCap}.`;
}

/**
 * Checks limits sent from Settings. `ramp: null` switches the gradual increase off.
 * Returns the clean limits, or a sentence saying what to fix.
 */
export function validateMailboxLimits(input: unknown, today: string): MailboxLimits | string {
  const p = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const dailyCap = int(p.dailyCap, 1, MAX_MAILBOX_DAILY_CAP);
  if (dailyCap === null) return `The daily limit must be between 1 and ${MAX_MAILBOX_DAILY_CAP}.`;
  const ramp = p.ramp && typeof p.ramp === "object" ? (p.ramp as Record<string, unknown>) : null;
  if (!ramp) return { ...DEFAULT_MAILBOX_LIMITS, dailyCap };
  const rampStart = int(ramp.start, 1, dailyCap);
  if (rampStart === null) return `Start the increase somewhere between 1 and the daily limit of ${dailyCap}.`;
  const rampStep = int(ramp.step, 1, 500);
  if (rampStep === null) return "Raise it by 1 to 500 emails each step.";
  const rampEveryDays = int(ramp.everyDays, 1, 90);
  if (rampEveryDays === null) return "Raise it every 1 to 90 days.";
  const startedOn = typeof ramp.startedOn === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ramp.startedOn) ? ramp.startedOn : today;
  return { dailyCap, rampStart, rampStep, rampEveryDays, rampStartedOn: startedOn };
}
