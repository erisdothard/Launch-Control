// When each queued email is expected to go (Max's Nov 25 list, sections 3 and 5: "clear visibility
// into when emails are scheduled to go out"). Pure: it repeats the sender's own arithmetic
// (send-campaigns/route.ts allowanceFor), which sends email number n of the day once n / dailyLimit
// of the sending window has passed, in list order.
//
// These are expected times, not promises: the address's own daily limit is shared with its other
// campaigns, and every email is checked again right before it goes. The page says so.
import { sendWindowProgress, SEND_WINDOW, type SendWindow } from "@/lib/email/sendWindow";

const MINUTE_MS = 60_000;

export interface ScheduleInput {
  now: Date;
  tz: string;
  window?: SendWindow;
  /** The campaign's own limit for a weekday (first emails plus its follow-ups). */
  dailyLimit: number;
  /** What it has already sent since the start of the team's day. */
  sentToday: number;
  /** Queued first emails, in the order they go. */
  queued: number;
  /** A scheduled start that hasn't come yet; nothing goes before it. */
  notBefore?: Date | null;
  /** The campaign's cap on people emailed, and how many first emails are out; emails past it are held. */
  maxLeads?: number | null;
  firstEmailsSent?: number;
}

/** The start of the sending window on the weekday at or after `from`, and that window's end. */
function windowFrom(from: Date, tz: string, window: SendWindow): { start: Date; end: Date } {
  const lengthMs = (window.endHour - window.startHour) * 60 * MINUTE_MS;
  // Walk forward a minute at a time until inside a window, then back to its first minute.
  let t = new Date(Math.floor(from.getTime() / MINUTE_MS) * MINUTE_MS);
  for (let i = 0; i < 60 * 24 * 4 && sendWindowProgress(t, tz, window) === null; i += 15) t = new Date(t.getTime() + 15 * MINUTE_MS);
  const progress = sendWindowProgress(t, tz, window) ?? 0;
  const start = new Date(t.getTime() - Math.round(progress * lengthMs));
  return { start, end: new Date(start.getTime() + lengthMs) };
}

/**
 * The expected send time of each queued first email, in order; null for one the campaign's own cap
 * on people holds back. Email n of a day goes once (n - 1) / dailyLimit of the window has passed,
 * so a day's batch is spread from the window's opening to its close; what doesn't fit goes on the
 * next weekday.
 */
export function expectedSendTimes(input: ScheduleInput): (Date | null)[] {
  const window = input.window ?? SEND_WINDOW;
  const daily = Math.max(1, Math.floor(input.dailyLimit));
  const out: (Date | null)[] = [];
  const capLeft = typeof input.maxLeads === "number" && input.maxLeads > 0 ? Math.max(0, input.maxLeads - (input.firstEmailsSent ?? 0)) : Infinity;
  const earliest = input.notBefore && input.notBefore.getTime() > input.now.getTime() ? input.notBefore : input.now;

  let day = windowFrom(earliest, input.tz, window);
  // Only today's window has anything already sent in it.
  const todayStart = windowFrom(input.now, input.tz, window).start.getTime();
  let usedToday = day.start.getTime() === todayStart && sendWindowProgress(input.now, input.tz, window) !== null ? Math.max(0, input.sentToday) : 0;
  let floor = earliest.getTime();

  for (let i = 0; i < input.queued; i++) {
    if (i >= capLeft) {
      out.push(null);
      continue;
    }
    if (usedToday >= daily) {
      day = windowFrom(new Date(day.end.getTime() + MINUTE_MS), input.tz, window);
      usedToday = 0;
      floor = day.start.getTime();
    }
    const slot = day.start.getTime() + (usedToday / daily) * (day.end.getTime() - day.start.getTime());
    out.push(new Date(Math.max(slot, floor)));
    usedToday += 1;
  }
  return out;
}

/** "today about 2:10 pm", "tomorrow about 8 am", "Monday about 9:30 am". */
export function expectedWords(at: Date, now: Date, tz: string): string {
  const dayKey = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  const days = Math.round((Date.parse(dayKey(at)) - Date.parse(dayKey(now))) / 86_400_000);
  // To the nearest ten minutes: the sender works a minute at a time and shares the mailbox.
  const rounded = new Date(Math.round(at.getTime() / (10 * MINUTE_MS)) * 10 * MINUTE_MS);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(rounded);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const clock = `${get("hour")}${get("minute") !== "00" ? `:${get("minute")}` : ""} ${get("dayPeriod").toLowerCase()}`;
  if (at.getTime() - now.getTime() < 2 * MINUTE_MS) return "any minute now";
  if (days <= 0) return `today about ${clock}`;
  if (days === 1) return `tomorrow about ${clock}`;
  const fmt = days < 7 ? { weekday: "long" as const } : { month: "short" as const, day: "numeric" as const };
  return `${new Intl.DateTimeFormat("en-US", { timeZone: tz, ...fmt }).format(at)} about ${clock}`;
}
