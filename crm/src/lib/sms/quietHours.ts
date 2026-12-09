import { ALL_US_ZONES, STATE_ZONES, stateCode, stateOfAreaCode } from "./areaCodes";

// When a text may go out: 8 a.m. to 8 p.m. in the recipient's own time zone (research:
// harness/research/texting-build.md section 2.6). Federal law allows 8 a.m. to 9 p.m.; Florida
// (501.616(6)) and Oklahoma (HB 3168) end at 8 p.m., and the product uses their window everywhere so
// one rule holds wherever the buyer is. The zone comes from the phone's area code and the lead's
// state together: every zone either one points at must be inside the window (a TN number spans
// Eastern and Central; an Indiana lead with a Chicago number gets both). Nothing known: every US
// zone, which is the stricter window. Daylight saving is handled by Intl per zone.

export const WINDOW_START_HOUR = 8;
/** The product's end of day, for every state (the Florida and Oklahoma rule). */
export const WINDOW_END_HOUR = 20;
/** What federal law alone allows (47 CFR 64.1200(c)(1)); kept to document the choice above. */
export const FEDERAL_END_HOUR = 21;
/** States whose own law ends the day at 8 p.m. */
export const EIGHT_PM_STATES: readonly string[] = ["FL", "OK"];

/** The end hour a state's law sets (before the product's own, stricter rule). */
export function legalEndHour(state: string | null): number {
  return state && EIGHT_PM_STATES.includes(state) ? 20 : FEDERAL_END_HOUR;
}

export interface Recipient {
  /** E.164 (+1NXXNXXXXXX) or any US-looking number. */
  phone: string;
  /** The lead's state, as an abbreviation or a name; null or "" when unknown. */
  state?: string | null;
}

/** The zones the window has to hold in, and why: "area code 615 (TN)", "state FL", "unknown". */
export function recipientZones(r: Recipient): { zones: string[]; basis: string[] } {
  const digits = r.phone.replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  const fromCode = national.length === 10 ? stateOfAreaCode(national.slice(0, 3)) : null;
  const fromLead = stateCode(r.state);
  const states = [...new Set([fromCode, fromLead].filter((s): s is string => Boolean(s)))];
  if (states.length === 0) return { zones: [...ALL_US_ZONES], basis: ["unknown"] };
  const basis = [
    ...(fromCode ? [`area code ${national.slice(0, 3)} (${fromCode})`] : []),
    ...(fromLead && fromLead !== fromCode ? [`state ${fromLead}`] : []),
  ];
  return { zones: [...new Set(states.flatMap((s) => STATE_ZONES[s] ?? ALL_US_ZONES))], basis };
}

/** Minutes past local midnight in a zone at an instant. */
export function localMinutes(at: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(at);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return (hour % 24) * 60 + minute;
}

const open = (minutes: number) => minutes >= WINDOW_START_HOUR * 60 && minutes < WINDOW_END_HOUR * 60;

export type QuietHoursResult = { ok: true; zones: string[] } | { ok: false; zones: string[]; reason: string };

/** Whether a text may go to this recipient at this instant. */
export function quietHoursCheck(at: Date, r: Recipient): QuietHoursResult {
  const { zones, basis } = recipientZones(r);
  const closed = zones.filter((z) => !open(localMinutes(at, z)));
  if (closed.length === 0) return { ok: true, zones };
  const where = basis[0] === "unknown" ? "their time zone isn't known, so every US zone counts" : `by ${basis.join(" and ")}`;
  return { ok: false, zones, reason: `Texts only go out 8 a.m. to 8 p.m. where the person is (${where}); it's outside that now.` };
}
