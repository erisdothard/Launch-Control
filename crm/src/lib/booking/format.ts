// How booking times read to a person, always in the dealer's time zone, and the booking emails'
// words (from copy.ts). Pure. Formatted on the server only, so the page never hydrates a time the
// browser would print differently.
import { BOOKING_COPY, fill } from "./copy";

const cache = new Map<string, Intl.DateTimeFormat>();
function fmt(timeZone: string, key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = `${timeZone}|${key}`;
  let f = cache.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, ...options });
    cache.set(k, f);
  }
  return f;
}

/** "Friday, December 12" */
export const dayLabel = (iso: string, timeZone: string): string => fmt(timeZone, "day", { weekday: "long", month: "long", day: "numeric" }).format(new Date(iso));
/** "Fri" and "Dec 12", for the day picker. */
export const weekdayShort = (iso: string, timeZone: string): string => fmt(timeZone, "wd", { weekday: "short" }).format(new Date(iso));
export const shortDate = (iso: string, timeZone: string): string => fmt(timeZone, "short", { month: "short", day: "numeric" }).format(new Date(iso));
/** "10:00 AM", with an ordinary space whatever the ICU version prints. */
export const timeLabel = (iso: string, timeZone: string): string =>
  fmt(timeZone, "time", { hour: "numeric", minute: "2-digit" }).format(new Date(iso)).replace(/\s/g, " ");

/** "Central Time": the zone as a buyer knows it; the IANA name when the runtime has no name for it. */
export function zoneLabel(timeZone: string, at: Date = new Date()): string {
  try {
    const part = fmt(timeZone, "zone", { timeZoneName: "longGeneric" })
      .formatToParts(at)
      .find((p) => p.type === "timeZoneName")?.value;
    return part && !/^GMT/.test(part) ? part : timeZone.replace(/_/g, " ");
  } catch {
    return timeZone.replace(/_/g, " ");
  }
}

export type BookingEmailKind = "booked" | "changed" | "cancelled";

export interface BookingEmailInput {
  kind: BookingEmailKind;
  firstName: string;
  dealerName: string;
  visitType: string;
  start: string;
  timeZone: string;
  vehicle: string;
  address: string;
  link: string;
}

/** The buyer's email for a booking, a new time or a cancellation: subject and plain-text body. */
export function bookingEmail(input: BookingEmailInput): { subject: string; body: string } {
  const E = BOOKING_COPY.email;
  const values = {
    first: input.firstName.trim(),
    dealer: input.dealerName.trim(),
    visitType: input.visitType.trim().toLowerCase(),
    day: dayLabel(input.start, input.timeZone),
    time: timeLabel(input.start, input.timeZone),
    zone: zoneLabel(input.timeZone, new Date(input.start)),
    vehicle: input.vehicle.trim(),
    address: input.address.replace(/\s*\n\s*/g, ", ").trim(),
    link: input.link,
  };
  const subject = fill(input.kind === "booked" ? E.bookedSubject : input.kind === "changed" ? E.changedSubject : E.cancelledSubject, values);
  const cancelled = input.kind === "cancelled";
  const lines = [
    values.first ? fill(E.greeting, values) : E.greetingNoName,
    "",
    fill(cancelled ? E.cancelled : input.kind === "changed" ? E.changed : E.booked, values),
    ...(!cancelled && values.vehicle ? [fill(E.vehicle, values)] : []),
    ...(!cancelled && values.address ? [fill(E.address, values)] : []),
    "",
    fill(cancelled ? E.rebook : E.manage, values),
    ...(cancelled ? [] : [E.invite]),
    "",
    fill(E.signOff, values),
    "",
    fill(E.disclosure, values),
  ];
  return { subject, body: lines.join("\n") };
}
