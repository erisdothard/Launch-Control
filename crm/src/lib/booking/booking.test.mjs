// Booking link (dealer product, step 3): slots, the signed token, double-booking refusal, the invite
// and the booking emails (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/booking/booking.test.mjs
// All names, dealers and addresses below are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

const SRC = new URL("../../", import.meta.url).href;
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        if (s.startsWith("@/")) return next(${JSON.stringify(SRC)} + s.slice(2) + ".ts", c);
        if (s.startsWith("./") && !s.endsWith(".ts") && c.parentURL?.endsWith(".ts")) return next(s + ".ts", c);
        return next(s, c);
      }`
    )
);
const { generateSlots, findSlot, zonedToUtc, localParts, validateBookingSettings, parseHours, hoursToJson, BOOKING_DEFAULTS } = await import("./slots.ts");
const { signBookingToken, readBookingToken, bookingTokenKey, BOOKING_TOKEN } = await import("./token.ts");
const { buildIcs, foldLine, icsText } = await import("./ics.ts");
const { bookingEmail, timeLabel, zoneLabel } = await import("./format.ts");

const NINE_TO_FIVE = { open: "09:00", close: "17:00" };
const settings = (over = {}) => ({
  enabled: true,
  hours: [null, NINE_TO_FIVE, NINE_TO_FIVE, NINE_TO_FIVE, NINE_TO_FIVE, NINE_TO_FIVE, { open: "09:00", close: "12:00" }],
  slotMinutes: 60,
  daysAhead: 7,
  minNoticeMinutes: 0,
  timeZone: "America/Chicago",
  visitTypes: ["Visit", "Test ride"],
  address: "100 Example Road, Sampletown",
  ...over,
});
// Monday 2026-12-07, 08:00 in Chicago (14:00Z, CST is UTC-6).
const MONDAY_8AM = new Date("2026-12-07T14:00:00Z");

// --- Time zones -------------------------------------------------------------------------------------

test("a wall time converts to UTC with the zone's offset on that day", () => {
  assert.equal(new Date(zonedToUtc("2026-12-07", "09:00", "America/Chicago")).toISOString(), "2026-12-07T15:00:00.000Z");
  assert.equal(new Date(zonedToUtc("2026-07-06", "09:00", "America/Chicago")).toISOString(), "2026-07-06T14:00:00.000Z");
  assert.equal(new Date(zonedToUtc("2026-07-06", "09:00", "America/Phoenix")).toISOString(), "2026-07-06T16:00:00.000Z");
});

test("the hour skipped in spring has no time; the repeated autumn hour resolves to its first pass", () => {
  assert.equal(zonedToUtc("2026-03-08", "02:30", "America/New_York"), null);
  assert.equal(new Date(zonedToUtc("2026-03-08", "03:00", "America/New_York")).toISOString(), "2026-03-08T07:00:00.000Z");
  assert.equal(new Date(zonedToUtc("2026-11-01", "01:30", "America/New_York")).toISOString(), "2026-11-01T05:30:00.000Z");
  assert.equal(zonedToUtc("2026-02-30", "09:00", "America/New_York"), null);
  assert.equal(zonedToUtc("2026-03-08", "9:00", "America/New_York"), null);
});

test("localParts reads the local day, time and weekday", () => {
  const p = localParts(Date.parse("2026-12-08T03:30:00Z"), "America/Chicago");
  assert.deepEqual([p.date, p.time, p.weekday], ["2026-12-07", "21:30", 1]);
});

// --- Slot generation --------------------------------------------------------------------------------

test("slots follow the open hours, the slot length and skip closed days", () => {
  const slots = generateSlots(settings(), MONDAY_8AM);
  const monday = slots.filter((s) => s.date === "2026-12-07");
  assert.deepEqual(monday.map((s) => s.time), ["09:00", "10:00", "11:00", "12:00", "13:00", "14:00", "15:00", "16:00"]);
  assert.equal(monday[0].start, "2026-12-07T15:00:00.000Z");
  assert.equal(monday[0].end, "2026-12-07T16:00:00.000Z");
  assert.deepEqual(slots.filter((s) => s.date === "2026-12-12").map((s) => s.time), ["09:00", "10:00", "11:00"]);
  assert.equal(slots.filter((s) => s.date === "2026-12-13").length, 0, "Sunday is closed");
  // 45-minute visits: only whole visits that end by closing time.
  const short = generateSlots(settings({ slotMinutes: 45 }), MONDAY_8AM).filter((s) => s.date === "2026-12-07");
  assert.equal(short.at(-1).time, "15:45");
  assert.equal(short.length, 10);
});

test("minimum notice drops slots that start too soon", () => {
  const noon = new Date("2026-12-07T18:00:00Z"); // 12:00 Chicago
  const slots = generateSlots(settings({ minNoticeMinutes: 120 }), noon).filter((s) => s.date === "2026-12-07");
  assert.deepEqual(slots.map((s) => s.time), ["14:00", "15:00", "16:00"]);
  const late = generateSlots(settings({ minNoticeMinutes: 24 * 60 }), noon);
  assert.equal(late[0].start, "2026-12-08T18:00:00.000Z");
});

test("days ahead runs from today through that many days after", () => {
  const slots = generateSlots(settings({ daysAhead: 2 }), MONDAY_8AM);
  assert.deepEqual([...new Set(slots.map((s) => s.date))], ["2026-12-07", "2026-12-08", "2026-12-09"]);
});

test("today is the dealer's today, not the server's UTC day", () => {
  // 23:30 Monday in Chicago is already Tuesday in UTC.
  const slots = generateSlots(settings({ daysAhead: 1 }), new Date("2026-12-08T05:30:00Z"));
  assert.deepEqual([...new Set(slots.map((s) => s.date))], ["2026-12-08"]);
});

test("across the spring change, 9 AM stays 9 AM and the skipped hour has no slot", () => {
  const ny = settings({ timeZone: "America/New_York", hours: Array(7).fill({ open: "01:00", close: "04:00" }), daysAhead: 2 });
  const slots = generateSlots(ny, new Date("2026-03-07T05:00:00Z")); // Sat 00:00 EST
  const sunday = slots.filter((s) => s.date === "2026-03-08");
  assert.deepEqual(sunday.map((s) => s.time), ["01:00", "03:00"], "02:00 doesn't exist on Mar 8");
  assert.equal(sunday[1].start, "2026-03-08T07:00:00.000Z");
  const weekday = generateSlots(settings({ timeZone: "America/New_York", daysAhead: 3 }), new Date("2026-03-06T12:00:00Z"));
  const nine = weekday.filter((s) => s.time === "09:00").map((s) => s.start);
  assert.ok(nine.includes("2026-03-06T14:00:00.000Z"), "Friday 9 AM EST is 14:00Z");
  assert.ok(nine.includes("2026-03-09T13:00:00.000Z"), "Monday 9 AM EDT is 13:00Z");
});

test("across the autumn change, the repeated hour gets one slot", () => {
  const ny = settings({ timeZone: "America/New_York", hours: Array(7).fill({ open: "00:00", close: "03:00" }), daysAhead: 1 });
  const sunday = generateSlots(ny, new Date("2026-10-31T12:00:00Z")).filter((s) => s.date === "2026-11-01");
  assert.deepEqual(sunday.map((s) => s.time), ["00:00", "01:00", "02:00"]);
  assert.equal(sunday[1].start, "2026-11-01T05:00:00.000Z");
});

test("booked visits are left out, including partial overlaps", () => {
  const taken = [
    { startsAt: "2026-12-07T15:00:00.000Z", endsAt: "2026-12-07T16:00:00.000Z" },
    { startsAt: "2026-12-07T17:30:00.000Z", endsAt: "2026-12-07T18:00:00.000Z" },
  ];
  const monday = generateSlots(settings(), MONDAY_8AM, taken).filter((s) => s.date === "2026-12-07");
  assert.deepEqual(monday.map((s) => s.time), ["10:00", "12:00", "13:00", "14:00", "15:00", "16:00"]);
});

test("a bad time zone or slot length gives no slots rather than wrong ones", () => {
  assert.deepEqual(generateSlots(settings({ timeZone: "Mars/Olympus" }), MONDAY_8AM), []);
  assert.deepEqual(generateSlots(settings({ slotMinutes: 0 }), MONDAY_8AM), []);
});

// --- Double-booking refusal -------------------------------------------------------------------------

test("findSlot accepts an offered time and refuses a taken, unoffered or malformed one", () => {
  const s = settings();
  assert.equal(findSlot("2026-12-07T15:00:00.000Z", s, MONDAY_8AM, []).time, "09:00");
  assert.equal(findSlot("2026-12-07T15:00:00Z", s, MONDAY_8AM, []).time, "09:00", "any ISO spelling of the instant");
  const taken = [{ startsAt: "2026-12-07T15:00:00.000Z", endsAt: "2026-12-07T16:00:00.000Z" }];
  assert.equal(findSlot("2026-12-07T15:00:00.000Z", s, MONDAY_8AM, taken), null, "someone else has it");
  assert.equal(findSlot("2026-12-07T15:30:00.000Z", s, MONDAY_8AM, []), null, "not on the slot grid");
  assert.equal(findSlot("2026-12-13T15:00:00.000Z", s, MONDAY_8AM, []), null, "closed day");
  assert.equal(findSlot("2026-12-07T13:00:00.000Z", s, MONDAY_8AM, []), null, "before opening");
  assert.equal(findSlot("2026-12-07T15:00:00.000Z", s, new Date("2026-12-07T15:30:00Z"), []), null, "already past");
  assert.equal(findSlot("not a date", s, MONDAY_8AM, []), null);
  assert.equal(findSlot(1765119600000, s, MONDAY_8AM, []), null);
});

// --- Settings ---------------------------------------------------------------------------------------

test("settings validation accepts good input and refuses each bad field", () => {
  const good = {
    hours: [null, NINE_TO_FIVE, NINE_TO_FIVE, null, null, null, null],
    slotMinutes: "30",
    daysAhead: 10,
    minNoticeMinutes: 60,
    timeZone: "America/Denver",
    visitTypes: [" Visit ", "Test  ride", "", "Visit"],
    address: "  100 Example Road  ",
  };
  const ok = validateBookingSettings(good);
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.settings.visitTypes, ["Visit", "Test ride"]);
  assert.equal(ok.settings.slotMinutes, 30);
  assert.equal(ok.settings.address, "100 Example Road");
  const bad = (over) => validateBookingSettings({ ...good, ...over });
  assert.equal(bad({ hours: Array(7).fill(null) }).ok, false);
  assert.equal(bad({ hours: [null, { open: "17:00", close: "09:00" }] }).ok, false);
  assert.equal(bad({ hours: [null, { open: "9am", close: "5pm" }] }).ok, false);
  assert.equal(bad({ slotMinutes: 5 }).ok, false);
  assert.equal(bad({ daysAhead: 0 }).ok, false);
  assert.equal(bad({ daysAhead: 1.5 }).ok, false);
  assert.equal(bad({ minNoticeMinutes: -1 }).ok, false);
  assert.equal(bad({ timeZone: "Nowhere/Else" }).ok, false);
  assert.equal(bad({ visitTypes: [] }).ok, false);
  assert.equal(bad({ visitTypes: ["x".repeat(41)] }).ok, false);
  assert.equal(bad({ address: "x".repeat(301) }).ok, false);
  assert.equal(validateBookingSettings(null).ok, false);
});

test("stored hours round-trip, and junk in the column reads as closed", () => {
  assert.deepEqual(parseHours(hoursToJson(BOOKING_DEFAULTS.hours)), BOOKING_DEFAULTS.hours);
  assert.deepEqual(parseHours({ 1: { open: "17:00", close: "09:00" }, 2: "x", 3: { open: "08:00", close: "12:00" } }), [null, null, null, { open: "08:00", close: "12:00" }, null, null, null]);
  assert.deepEqual(parseHours(null), Array(7).fill(null));
});

// --- Token ------------------------------------------------------------------------------------------

const SECRET = "test-secret-not-real";
const TARGET = { leadId: "6f1c2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b", endpointId: "0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d" };

test("a signed token reads back as the same lead and intake point", () => {
  const token = signBookingToken(TARGET, SECRET);
  assert.match(token, BOOKING_TOKEN);
  assert.equal(token.length, 68);
  assert.deepEqual(readBookingToken(token, SECRET), TARGET);
});

test("a tampered, re-signed or malformed token is refused", () => {
  const token = signBookingToken(TARGET, SECRET);
  assert.equal(readBookingToken(token, "another-secret"), null);
  assert.equal(readBookingToken(token, ""), null);
  const other = signBookingToken({ ...TARGET, leadId: "11111111-2222-4333-8444-555555555555" }, SECRET);
  // Someone else's payload with this token's signature.
  assert.equal(readBookingToken(`${other.split(".")[0]}.${token.split(".")[1]}`, SECRET), null);
  const flipped = token.slice(0, 10) + (token[10] === "A" ? "B" : "A") + token.slice(11);
  assert.equal(readBookingToken(flipped, SECRET), null);
  assert.equal(readBookingToken(`${token}x`, SECRET), null);
  assert.equal(readBookingToken(token.replace(".", ""), SECRET), null);
  assert.equal(readBookingToken(undefined, SECRET), null);
  assert.throws(() => signBookingToken(TARGET, ""));
  assert.throws(() => signBookingToken({ leadId: "x", endpointId: TARGET.endpointId }, SECRET));
});

test("the rate-limit key is a hash, never the token", () => {
  const token = signBookingToken(TARGET, SECRET);
  assert.match(bookingTokenKey(token), /^[0-9a-f]{64}$/);
  assert.ok(!bookingTokenKey(token).includes(token));
});

// --- Invite and emails ------------------------------------------------------------------------------

const invite = (over = {}) => ({
  method: "REQUEST",
  uid: "event-1@crm.example.com",
  sequence: 1765100000,
  start: "2026-12-07T15:00:00.000Z",
  end: "2026-12-07T16:00:00.000Z",
  summary: "Test ride at Example Powersports",
  description: "Change or cancel: https://crm.example.com/book/abc",
  location: "100 Example Road, Sampletown",
  organizerName: "Example Powersports",
  organizerEmail: "sales@example.com",
  attendeeEmail: "sam@example.com",
  attendeeName: "Sam Rider",
  stamp: new Date("2026-12-06T12:00:00Z"),
  ...over,
});

test("the invite is a valid REQUEST, with escaped text, UTC times and CRLF lines", () => {
  const ics = buildIcs(invite());
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.match(ics, /\r\nMETHOD:REQUEST\r\n/);
  assert.match(ics, /\r\nDTSTART:20261207T150000Z\r\n/);
  assert.match(ics, /\r\nDTEND:20261207T160000Z\r\n/);
  assert.match(ics, /\r\nLOCATION:100 Example Road\\, Sampletown\r\n/);
  assert.match(ics, /\r\nSTATUS:CONFIRMED\r\n/);
  assert.ok(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75));
  const cancel = buildIcs(invite({ method: "CANCEL" }));
  assert.match(cancel, /\r\nMETHOD:CANCEL\r\n[\s\S]*\r\nSTATUS:CANCELLED\r\n/);
  assert.equal(icsText("a;b,c\\d\ne"), "a\\;b\\,c\\\\d\\ne");
  assert.equal(foldLine("x".repeat(160)).split("\r\n ").join(""), "x".repeat(160));
});

test("the confirmation email names the visit, the time in the dealer's zone and the link", () => {
  const link = "https://crm.example.com/book/abc";
  const { subject, body } = bookingEmail({
    kind: "booked",
    firstName: "Sam",
    dealerName: "Example Powersports",
    visitType: "Test ride",
    start: "2026-12-07T15:00:00.000Z",
    timeZone: "America/Chicago",
    vehicle: "new 2026 Examplo Trail 700",
    address: "100 Example Road\nSampletown",
    link,
  });
  assert.equal(timeLabel("2026-12-07T15:00:00.000Z", "America/Chicago"), "9:00 AM");
  assert.equal(subject, "Your test ride at Example Powersports: Monday, December 7 at 9:00 AM");
  assert.ok(body.startsWith("Hi Sam,\n"));
  assert.match(body, new RegExp(`Monday, December 7 at 9:00 AM \\(${zoneLabel("America/Chicago", new Date("2026-12-07T15:00:00Z"))}\\)`));
  assert.match(body, /Address: 100 Example Road, Sampletown/);
  assert.equal(body.split(link).length, 2, "the link once");
  assert.match(body, /sent automatically for Example Powersports\.$/);
  const cancelled = bookingEmail({ kind: "cancelled", firstName: "", dealerName: "Example Powersports", visitType: "Visit", start: "2026-12-07T15:00:00.000Z", timeZone: "America/Chicago", vehicle: "", address: "", link });
  assert.match(cancelled.subject, /is cancelled$/);
  assert.ok(cancelled.body.startsWith("Hi,\n"));
  assert.ok(!/invite is attached/.test(cancelled.body));
});
