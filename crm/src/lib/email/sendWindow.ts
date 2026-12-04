// When campaign mail may go out. Pure (no imports), so node's test runner can load it directly.

/** Weekday hours, team time: mail goes out from startHour up to (not including) endHour. */
export interface SendWindow {
  startHour: number;
  endHour: number;
}

/**
 * The window when nothing else is set: 8 to 5 on weekdays, team time. The team's own hours live in
 * automation_settings.send_window_start_hour / send_window_end_hour (Settings, Autopilot).
 */
export const SEND_WINDOW: SendWindow = { startHour: 8, endHour: 17 };

/** Stored hours as a window; anything missing, out of range or back to front gives the default. */
export function cleanSendWindow(startHour: unknown, endHour: unknown): SendWindow {
  const ok = (n: unknown, min: number, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
  if (!ok(startHour, 0, 23) || !ok(endHour, 1, 24) || endHour <= startHour) return SEND_WINDOW;
  return { startHour, endHour };
}

/**
 * How far through the team's sending window `now` is, 0 to 1; null outside it (a weekend, or
 * before or after the window's hours). Campaigns spread each day's batch across this window.
 */
export function sendWindowProgress(now: Date, tz: string, window: SendWindow = SEND_WINDOW): number | null {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  if (part("weekday") === "Sat" || part("weekday") === "Sun") return null;
  const minutes = Number(part("hour")) * 60 + Number(part("minute"));
  const start = window.startHour * 60;
  const end = window.endHour * 60;
  if (!Number.isFinite(minutes) || minutes < start || minutes >= end) return null;
  return (minutes - start) / (end - start);
}

/** "8 am", "5 pm", "noon", "midnight": an hour of the day the way people say it. */
export function hourWords(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  if (h === 0) return "midnight";
  if (h === 12) return "noon";
  return `${h % 12} ${h < 12 ? "am" : "pm"}`;
}
