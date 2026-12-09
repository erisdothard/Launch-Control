// The calendar invite attached to a booking email (RFC 5545). Pure. REQUEST adds or moves the
// visit in the buyer's calendar; CANCEL with the same UID removes it. SEQUENCE must grow with each
// change, so callers pass the time of the change in seconds.

export interface IcsEvent {
  method: "REQUEST" | "CANCEL";
  uid: string;
  sequence: number;
  start: string;
  end: string;
  summary: string;
  description: string;
  location: string;
  organizerName: string;
  organizerEmail: string;
  attendeeEmail: string;
  attendeeName: string;
  stamp: Date;
}

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Text values escaped: backslash, semicolon, comma, and line breaks as \n. */
export function icsText(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n?|\n/g, "\\n");
}

/** A parameter value (CN=...): quoted, with quotes and line breaks dropped. */
const param = (s: string) => `"${s.replace(/["\r\n]/g, "").trim()}"`;
const mailto = (s: string) => `mailto:${s.replace(/[\s"<>;,]/g, "")}`;

/** Lines longer than 75 octets folded with CRLF + space, never inside a UTF-8 character. */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch, "utf8");
    if (size + n > (out.length ? 74 : 75)) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += ch;
    size += n;
  }
  out.push(current);
  return out.join("\r\n ");
}

export function buildIcs(e: IcsEvent): string {
  const cancel = e.method === "CANCEL";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Launch Control//Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${e.method}`,
    "BEGIN:VEVENT",
    `UID:${e.uid.replace(/[\s;,]/g, "")}`,
    `SEQUENCE:${Math.max(0, Math.floor(e.sequence))}`,
    `DTSTAMP:${utc(e.stamp)}`,
    `DTSTART:${utc(new Date(e.start))}`,
    `DTEND:${utc(new Date(e.end))}`,
    `SUMMARY:${icsText(e.summary)}`,
    `DESCRIPTION:${icsText(e.description)}`,
    `LOCATION:${icsText(e.location)}`,
    `ORGANIZER;CN=${param(e.organizerName)}:${mailto(e.organizerEmail)}`,
    `ATTENDEE;CN=${param(e.attendeeName || e.attendeeEmail)};ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=FALSE:${mailto(e.attendeeEmail)}`,
    `STATUS:${cancel ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}
