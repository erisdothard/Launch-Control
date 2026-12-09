// Booking link (dealer product, step 3): an intake point's booking settings and the open times they
// give. Pure, no I/O and no date library, so the page, the server and the tests share one answer.
//
// Times are wall-clock times in the dealer's own time zone ("09:00" on a Saturday in
// America/Chicago), turned into UTC instants one slot at a time, so a daylight-saving change moves
// nothing a buyer sees. A wall time that doesn't exist that day (the hour skipped in spring) has no
// slot; a repeated one (the hour played twice in autumn) gets one slot, at its first occurrence.
import { BOOKING_COPY, fill } from "./copy";

/** One open window on a weekday, "HH:MM" in the dealer's time zone. */
export interface OpenHours {
  open: string;
  close: string;
}

export interface BookingSettings {
  enabled: boolean;
  /** Index 0 is Sunday. Null: closed that day. */
  hours: (OpenHours | null)[];
  slotMinutes: number;
  /** Slots run from today through this many days after today. */
  daysAhead: number;
  minNoticeMinutes: number;
  timeZone: string;
  visitTypes: string[];
  address: string;
}

/** A booked time to keep clear: another buyer's visit at the same intake point. */
export interface Busy {
  startsAt: string;
  endsAt: string;
}

export interface Slot {
  /** UTC instants, ISO. */
  start: string;
  end: string;
  /** The dealer's local day and time, "YYYY-MM-DD" and "HH:MM". */
  date: string;
  time: string;
}

export const SLOT_MINUTES = [15, 20, 30, 45, 60, 90, 120] as const;
export const SLOT_MIN = 10;
export const SLOT_MAX = 240;
export const DAYS_AHEAD_MIN = 1;
export const DAYS_AHEAD_MAX = 60;
export const NOTICE_MAX_HOURS = 14 * 24;
export const VISIT_TYPES_MAX = 6;
export const VISIT_TYPE_LEN = 40;
export const ADDRESS_MAX = 300;
/** Never more slots than this on one page, whatever the settings say. */
export const MAX_SLOTS = 2000;
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;

const WEEKDAY_HOURS: OpenHours = { open: "09:00", close: "17:00" };
export const BOOKING_DEFAULTS: BookingSettings = {
  enabled: false,
  hours: [null, WEEKDAY_HOURS, WEEKDAY_HOURS, WEEKDAY_HOURS, WEEKDAY_HOURS, WEEKDAY_HOURS, { open: "09:00", close: "15:00" }],
  slotMinutes: 60,
  daysAhead: 14,
  minNoticeMinutes: 120,
  timeZone: "America/Chicago",
  visitTypes: ["Visit", "Test ride"],
  address: "",
};

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MINUTE_MS = 60_000;

export const minutesOf = (hhmm: string): number => {
  const m = HHMM.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
};
const hhmm = (minutes: number): string => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    formatters.set(timeZone, f);
  }
  return f;
}

/** A UTC instant as the local date, time and weekday in a time zone. */
export function localParts(ms: number, timeZone: string): { date: string; time: string; weekday: number; offsetMs: number } {
  const parts = partsFormatter(timeZone).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  const y = Number(get("year"));
  const mo = Number(get("month"));
  const d = Number(get("day"));
  const h = Number(get("hour")) % 24;
  const mi = Number(get("minute"));
  const local = Date.UTC(y, mo - 1, d, h, mi, Number(get("second")));
  return {
    date: `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
    time: hhmm(h * 60 + mi),
    weekday: new Date(Date.UTC(y, mo - 1, d)).getUTCDay(),
    offsetMs: local - Math.floor(ms / 1000) * 1000,
  };
}

/**
 * "2026-03-08" + "02:30" in a time zone -> the UTC instant in ms, or null when that wall time
 * doesn't exist there (the skipped spring hour) or the input is malformed. A repeated wall time
 * (autumn) resolves to its first occurrence.
 */
export function zonedToUtc(date: string, time: string, timeZone: string): number | null {
  if (!DATE.test(date) || !HHMM.test(time)) return null;
  const [y, mo, d] = date.split("-").map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, Math.floor(minutesOf(time) / 60), minutesOf(time) % 60);
  // The two offsets either side of the moment; one of them is right unless the time doesn't exist.
  const candidates = [...new Set([localParts(asUtc - 12 * 3600_000, timeZone).offsetMs, localParts(asUtc + 12 * 3600_000, timeZone).offsetMs])]
    .map((off) => asUtc - off)
    .filter((t) => {
      const p = localParts(t, timeZone);
      return p.date === date && p.time === time;
    })
    .sort((a, b) => a - b);
  return candidates.length ? candidates[0] : null;
}

/** "YYYY-MM-DD" plus n days, as a calendar date (no time zone involved). */
export function addDays(date: string, n: number): string {
  const [y, mo, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, d + n)).toISOString().slice(0, 10);
}

const overlaps = (aStart: number, aEnd: number, b: Busy) => aStart < Date.parse(b.endsAt) && Date.parse(b.startsAt) < aEnd;

/** Every open slot from now through the settings' last day, earliest first, none overlapping `taken`. */
export function generateSlots(settings: BookingSettings, now: Date, taken: readonly Busy[] = []): Slot[] {
  if (!isTimeZone(settings.timeZone) || settings.slotMinutes < SLOT_MIN) return [];
  const earliest = now.getTime() + Math.max(0, settings.minNoticeMinutes) * MINUTE_MS;
  const today = localParts(now.getTime(), settings.timeZone).date;
  const slots: Slot[] = [];
  for (let i = 0; i <= settings.daysAhead; i++) {
    const date = addDays(today, i);
    const [y, mo, d] = date.split("-").map(Number);
    const window = settings.hours[new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
    if (!window) continue;
    const open = minutesOf(window.open);
    const close = minutesOf(window.close);
    if (!(open < close)) continue;
    for (let m = open; m + settings.slotMinutes <= close; m += settings.slotMinutes) {
      const time = hhmm(m);
      const start = zonedToUtc(date, time, settings.timeZone);
      if (start === null || start < earliest) continue;
      const end = start + settings.slotMinutes * MINUTE_MS;
      if (taken.some((b) => overlaps(start, end, b))) continue;
      slots.push({ start: new Date(start).toISOString(), end: new Date(end).toISOString(), date, time });
      if (slots.length >= MAX_SLOTS) return slots;
    }
  }
  return slots;
}

/**
 * The slot a buyer asked for, checked again on the server at the moment of booking: it must be one
 * the settings offer now and must not overlap a visit already booked. Null refuses the booking;
 * the database's unique index on (intake point, start) catches two buyers in the same instant.
 */
export function findSlot(startISO: unknown, settings: BookingSettings, now: Date, taken: readonly Busy[]): Slot | null {
  if (typeof startISO !== "string" || startISO.length > 40) return null;
  const start = Date.parse(startISO);
  if (Number.isNaN(start)) return null;
  return generateSlots(settings, now, taken).find((s) => Date.parse(s.start) === start) ?? null;
}

// --- Settings: stored shape and validation ----------------------------------------------------------

/** booking_hours as stored: {"0": {"open":"09:00","close":"17:00"}, ...}; a missing day is closed. */
export function parseHours(value: unknown): (OpenHours | null)[] {
  const obj = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  return WEEKDAYS.map((_, i) => {
    const w = obj[String(i)];
    if (!w || typeof w !== "object") return null;
    const { open, close } = w as Record<string, unknown>;
    return typeof open === "string" && typeof close === "string" && HHMM.test(open) && HHMM.test(close) && minutesOf(open) < minutesOf(close) ? { open, close } : null;
  });
}

export function hoursToJson(hours: readonly (OpenHours | null)[]): Record<string, OpenHours> {
  const out: Record<string, OpenHours> = {};
  hours.forEach((w, i) => {
    if (w) out[String(i)] = { open: w.open, close: w.close };
  });
  return out;
}

export type BookingSettingsInput = Omit<BookingSettings, "enabled">;
export type Validated = { ok: true; settings: BookingSettingsInput } | { ok: false; error: string };

const S = BOOKING_COPY.settings;
const int = (v: unknown): number => (typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN);

/** Everything a person typed in Settings > Lead intake > Booking link, checked on the server. */
export function validateBookingSettings(input: unknown): Validated {
  if (!input || typeof input !== "object") return { ok: false, error: S.hoursFormat };
  const o = input as Record<string, unknown>;
  const rawHours = Array.isArray(o.hours) ? o.hours : [];
  const hours: (OpenHours | null)[] = [];
  for (let i = 0; i < 7; i++) {
    const w = rawHours[i];
    if (!w) {
      hours.push(null);
      continue;
    }
    const { open, close } = w as Record<string, unknown>;
    if (typeof open !== "string" || typeof close !== "string" || !HHMM.test(open) || !HHMM.test(close)) return { ok: false, error: S.hoursFormat };
    if (minutesOf(open) >= minutesOf(close)) return { ok: false, error: fill(S.hoursClosed, { day: WEEKDAYS[i] }) };
    hours.push({ open, close });
  }
  if (!hours.some(Boolean)) return { ok: false, error: S.noOpenDay };
  const slotMinutes = int(o.slotMinutes);
  if (!Number.isInteger(slotMinutes) || slotMinutes < SLOT_MIN || slotMinutes > SLOT_MAX) return { ok: false, error: fill(S.slot, { min: SLOT_MIN, max: SLOT_MAX }) };
  const daysAhead = int(o.daysAhead);
  if (!Number.isInteger(daysAhead) || daysAhead < DAYS_AHEAD_MIN || daysAhead > DAYS_AHEAD_MAX) return { ok: false, error: fill(S.daysAhead, { min: DAYS_AHEAD_MIN, max: DAYS_AHEAD_MAX }) };
  const minNoticeMinutes = int(o.minNoticeMinutes);
  if (!Number.isInteger(minNoticeMinutes) || minNoticeMinutes < 0 || minNoticeMinutes > NOTICE_MAX_HOURS * 60) return { ok: false, error: fill(S.notice, { max: NOTICE_MAX_HOURS }) };
  if (!isTimeZone(o.timeZone)) return { ok: false, error: S.timeZone };
  const types = (Array.isArray(o.visitTypes) ? o.visitTypes : []).map((t) => (typeof t === "string" ? t.replace(/\s+/g, " ").trim() : ""));
  const visitTypes = [...new Set(types.filter(Boolean))];
  if (visitTypes.length === 0 || visitTypes.length > VISIT_TYPES_MAX || visitTypes.some((t) => t.length > VISIT_TYPE_LEN) || types.length > VISIT_TYPES_MAX * 2) {
    return { ok: false, error: fill(S.visitTypes, { max: VISIT_TYPES_MAX, len: VISIT_TYPE_LEN }) };
  }
  const address = typeof o.address === "string" ? o.address.replace(/\r\n?/g, "\n").trim() : "";
  if (address.length > ADDRESS_MAX) return { ok: false, error: fill(S.address, { max: ADDRESS_MAX }) };
  return { ok: true, settings: { hours, slotMinutes, daysAhead, minNoticeMinutes, timeZone: o.timeZone as string, visitTypes, address } };
}
