import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo/mode";
import { sendEmail } from "@/lib/email/send";
import { logActivity } from "@/lib/store/activity";
import { unitTitle } from "@/lib/leads/instantReplyCore";
import type { LeadVehicle } from "@/lib/leads/inboundCore";
import { BOOKING_COPY, fill } from "./copy";
import { bookingEmail, dayLabel, shortDate, timeLabel, weekdayShort, zoneLabel, type BookingEmailKind } from "./format";
import { buildIcs } from "./ics";
import { BOOKING_DEFAULTS, findSlot, generateSlots, localParts, parseHours, type BookingSettings, type Busy, type Slot } from "./slots";
import { bookingTokenKey, readBookingToken, signBookingToken, type BookingTarget } from "./token";

// The booking link (dealer product, step 3), server side. Three callers:
//   lib/leads/instantReply.ts  bookingLinkFor: the lead's own link for the first reply's next step
//   app/book/[token]/page.tsx   loadBookingPage: what the buyer sees
//   app/book/[token]/actions.ts bookVisit / cancelVisit: book, change or cancel from the same link
// The page has no login: the signed token (token.ts) is the whole credential, so every action reads
// it again, is rate-limited by it, and acts only on the one lead and intake point it names. Runs with
// the service role (the buyer has no session); the demo has no service key, so it says booking isn't
// available there. A booking is a calendar_events row tied to the lead and the intake point
// (migration 20261208000005): it shows in Calendar, on Today's agenda for its day and on the lead.

type Db = SupabaseClient<Database>;
const untyped = (db: Db) => db as unknown as SupabaseClient;

const UNIQUE_VIOLATION = "23505";
const SENT_BY = "booking-page";
/** Booking, change and cancel attempts one link may make in the window. */
const RATE_MAX = 10;
const RATE_WINDOW_MS = 60 * 60 * 1000;
const NAME_MAX = 120;
const PHONE_MAX = 40;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Visits read per page load; far more than any one dealer's booking window holds. */
const MAX_TAKEN = 2000;
const C = BOOKING_COPY;

// --- Configuration ----------------------------------------------------------------------------------

/** The key the links are signed with. Rotating it retires every link already sent. */
export function bookingSecret(): string {
  return process.env.BOOKING_SECRET || process.env.AUTOMATION_SECRET || "";
}

/** Where buyers reach this CRM: CRM_PUBLIC_URL, else the production address Vercel gives. */
export function bookingBaseUrl(): string | null {
  const configured = process.env.CRM_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (configured) return configured;
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  return production ? `https://${production.replace(/^https?:\/\//, "").replace(/\/+$/, "")}` : null;
}

/** Why links can't be made on this deployment, in words for Settings; null when they can. */
export function bookingNotReady(): string | null {
  if (isDemoMode()) return "The demo doesn't take bookings.";
  if (!bookingSecret()) return "Booking links need BOOKING_SECRET (or AUTOMATION_SECRET) set on the server.";
  if (!bookingBaseUrl()) return "Booking links need CRM_PUBLIC_URL set on the server, so the link points at this CRM.";
  return null;
}

function pageUrl(target: BookingTarget): string | null {
  const base = bookingBaseUrl();
  const secret = bookingSecret();
  if (!base || !secret) return null;
  return `${base}/book/${signBookingToken(target, secret)}`;
}

const missingColumn = (e: { code?: string | null } | null) => e?.code === "42703" || e?.code === "PGRST204";

/**
 * The lead's booking page for the instant reply, or null: Booking link off, the intake point gone or
 * off, the booking migration not applied yet, or the server can't sign links. Never throws.
 */
export async function bookingLinkFor(db: Db, leadId: string, endpointId: string): Promise<string | null> {
  try {
    const { data, error } = await untyped(db).from("lead_intake_endpoints").select("active, booking_enabled").eq("id", endpointId).maybeSingle();
    if (error) {
      if (!missingColumn(error)) console.error("[booking] settings not read", endpointId, error.message);
      return null;
    }
    const row = data as { active: boolean; booking_enabled: boolean } | null;
    if (!row?.active || !row.booking_enabled) return null;
    const url = pageUrl({ leadId, endpointId });
    if (!url) console.error("[booking] link not made: BOOKING_SECRET/AUTOMATION_SECRET or CRM_PUBLIC_URL missing");
    return url;
  } catch (err) {
    console.error("[booking] link not made", endpointId, err instanceof Error ? err.message : err);
    return null;
  }
}

// --- Reading one link's state ------------------------------------------------------------------------

const ENDPOINT_COLUMNS =
  "id, active, dealer_name, send_account_id, booking_enabled, booking_hours, booking_slot_minutes, booking_days_ahead, booking_min_notice_minutes, booking_timezone, booking_visit_types, booking_address";

interface EndpointRow {
  id: string;
  active: boolean;
  dealer_name: string | null;
  send_account_id: string | null;
  booking_enabled: boolean;
  booking_hours: unknown;
  booking_slot_minutes: number;
  booking_days_ahead: number;
  booking_min_notice_minutes: number;
  booking_timezone: string;
  booking_visit_types: string[] | null;
  booking_address: string | null;
}

export function settingsFromRow(r: Pick<EndpointRow, Exclude<keyof EndpointRow, "id" | "active" | "dealer_name" | "send_account_id">>): BookingSettings {
  return {
    enabled: r.booking_enabled === true,
    hours: parseHours(r.booking_hours),
    slotMinutes: r.booking_slot_minutes ?? BOOKING_DEFAULTS.slotMinutes,
    daysAhead: r.booking_days_ahead ?? BOOKING_DEFAULTS.daysAhead,
    minNoticeMinutes: r.booking_min_notice_minutes ?? BOOKING_DEFAULTS.minNoticeMinutes,
    timeZone: r.booking_timezone || BOOKING_DEFAULTS.timeZone,
    visitTypes: r.booking_visit_types?.length ? r.booking_visit_types : BOOKING_DEFAULTS.visitTypes,
    address: r.booking_address ?? "",
  };
}

interface LeadRow {
  id: string;
  business_name: string;
  contact_name: string | null;
  email: string;
  phone: string;
  status: string;
  notes: string;
}

interface BookingRow {
  id: string;
  starts_at: string;
  ends_at: string;
  visit_type: string | null;
}

interface Context {
  admin: Db;
  target: BookingTarget;
  endpoint: EndpointRow;
  settings: BookingSettings;
  dealerName: string;
  lead: LeadRow;
  vehicle: string;
  /** The lead's next visit at this intake point, if any. */
  current: BookingRow | null;
  /** Other visits booked at this intake point from now on. */
  taken: (Busy & { id: string })[];
  /** Booking on and the intake point receiving: new times can be picked. */
  open: boolean;
}

type Loaded = { ok: true; ctx: Context } | { ok: false; reason: "invalid" | "closed" | "unavailable" };

async function loadContext(token: unknown, now: Date): Promise<Loaded> {
  if (isDemoMode()) return { ok: false, reason: "unavailable" };
  const target = readBookingToken(token, bookingSecret());
  if (!target) return { ok: false, reason: "invalid" };
  const admin = createServiceRoleClient();
  if (!admin) return { ok: false, reason: "unavailable" };
  const db = untyped(admin);

  const [endpointRes, leadRes] = await Promise.all([
    db.from("lead_intake_endpoints").select(ENDPOINT_COLUMNS).eq("id", target.endpointId).maybeSingle(),
    db.from("leads").select("id, business_name, contact_name, email, phone, status, notes").eq("id", target.leadId).maybeSingle(),
  ]);
  if (endpointRes.error) {
    if (missingColumn(endpointRes.error)) return { ok: false, reason: "closed" };
    throw endpointRes.error;
  }
  if (leadRes.error) throw leadRes.error;
  const endpoint = endpointRes.data as EndpointRow | null;
  const lead = leadRes.data as LeadRow | null;
  if (!endpoint || !lead) return { ok: false, reason: "invalid" };
  const settings = settingsFromRow(endpoint);
  const dealerName = (endpoint.dealer_name ?? "").trim();

  const windowEnd = new Date(now.getTime() + (settings.daysAhead + 2) * DAY_MS).toISOString();
  const [bookedRes, mineRes, arrivalsRes] = await Promise.all([
    db.from("calendar_events").select("id, starts_at, ends_at").eq("intake_endpoint_id", endpoint.id).gt("ends_at", now.toISOString()).lt("starts_at", windowEnd).limit(MAX_TAKEN),
    db
      .from("calendar_events")
      .select("id, starts_at, ends_at, visit_type")
      .eq("lead_id", lead.id)
      .eq("intake_endpoint_id", endpoint.id)
      .gt("ends_at", now.toISOString())
      .order("starts_at", { ascending: true })
      .limit(1),
    db.from("inbound_leads").select("parsed, endpoint_id").eq("lead_id", lead.id).order("received_at", { ascending: false }).limit(10),
  ]);
  if (bookedRes.error) throw bookedRes.error;
  if (mineRes.error) throw mineRes.error;
  if (arrivalsRes.error) throw arrivalsRes.error;

  const arrivals = (arrivalsRes.data ?? []) as { parsed: { vehicle?: LeadVehicle | null } | null; endpoint_id: string | null }[];
  const withVehicle = arrivals.filter((a) => a.parsed?.vehicle);
  const arrival = withVehicle.find((a) => a.endpoint_id === endpoint.id) ?? withVehicle[0];
  const taken = ((bookedRes.data ?? []) as { id: string; starts_at: string; ends_at: string }[]).map((r) => ({ id: r.id, startsAt: r.starts_at, endsAt: r.ends_at }));

  return {
    ok: true,
    ctx: {
      admin,
      target,
      endpoint,
      settings,
      dealerName,
      lead,
      vehicle: unitTitle(arrival?.parsed?.vehicle ?? null),
      current: ((mineRes.data ?? []) as BookingRow[])[0] ?? null,
      taken,
      // No sending address means no confirmation email: closed, never a silent booking.
      open: endpoint.active && settings.enabled && Boolean(dealerName) && Boolean(endpoint.send_account_id),
    },
  };
}

// --- The page --------------------------------------------------------------------------------------

export interface SlotView {
  start: string;
  label: string;
}

export interface DayView {
  date: string;
  weekday: string;
  short: string;
  label: string;
  slots: SlotView[];
}

export interface CurrentView {
  visitType: string;
  day: string;
  time: string;
}

export type BookingPage =
  | { state: "invalid" | "closed" | "unavailable"; dealerName?: string }
  | {
      state: "open";
      /** False when booking was turned off after the link went out: only a booked visit can be cancelled. */
      bookable: boolean;
      dealerName: string;
      address: string;
      vehicle: string;
      visitTypes: string[];
      zone: string;
      name: string;
      phone: string;
      days: DayView[];
      current: CurrentView | null;
    };

function daysOf(slots: Slot[], timeZone: string): DayView[] {
  const days: DayView[] = [];
  for (const s of slots) {
    let day = days.at(-1);
    if (!day || day.date !== s.date) {
      day = { date: s.date, weekday: weekdayShort(s.start, timeZone), short: shortDate(s.start, timeZone), label: dayLabel(s.start, timeZone), slots: [] };
      days.push(day);
    }
    day.slots.push({ start: s.start, label: timeLabel(s.start, timeZone) });
  }
  return days;
}

/** What the booking page shows for a token. Never throws: a failure reads as "unavailable". */
export async function loadBookingPage(token: unknown): Promise<BookingPage> {
  const now = new Date();
  try {
    const loaded = await loadContext(token, now);
    if (!loaded.ok) return { state: loaded.reason };
    const { ctx } = loaded;
    if (!ctx.open && !ctx.current) return { state: "closed", dealerName: ctx.dealerName || undefined };
    const tz = ctx.settings.timeZone;
    const others = ctx.taken.filter((b) => b.id !== ctx.current?.id);
    return {
      state: "open",
      bookable: ctx.open,
      dealerName: ctx.dealerName || ctx.endpoint.dealer_name || "",
      address: ctx.settings.address,
      vehicle: ctx.vehicle,
      visitTypes: ctx.settings.visitTypes,
      zone: zoneLabel(tz, now),
      name: (ctx.lead.contact_name || ctx.lead.business_name || "").trim().slice(0, NAME_MAX),
      phone: (ctx.lead.phone ?? "").trim().slice(0, PHONE_MAX),
      days: ctx.open ? daysOf(generateSlots(ctx.settings, now, others), tz) : [],
      current: ctx.current
        ? { visitType: ctx.current.visit_type || ctx.settings.visitTypes[0], day: dayLabel(ctx.current.starts_at, tz), time: timeLabel(ctx.current.starts_at, tz) }
        : null,
    };
  } catch (err) {
    console.error("[booking] page not loaded", err instanceof Error ? err.message : err);
    return { state: "unavailable" };
  }
}

// --- Booking, changing and cancelling ---------------------------------------------------------------

export type BookingResult = { ok: true; emailSent: boolean } | { ok: false; error: string };

export interface BookInput {
  start: string;
  visitType: string;
  name: string;
  phone: string;
}

/** True while the link is under its limit; records this attempt. A limit that can't be read lets it through. */
async function underRateLimit(admin: Db, token: string, now: Date): Promise<boolean> {
  const db = untyped(admin);
  const key = bookingTokenKey(token);
  const { count, error } = await db
    .from("booking_page_hits")
    .select("id", { count: "exact", head: true })
    .eq("key", key)
    .gte("at", new Date(now.getTime() - RATE_WINDOW_MS).toISOString());
  if (error) {
    console.error("[booking] rate limit not read", error.message);
    return true;
  }
  if ((count ?? 0) >= RATE_MAX) return false;
  const { error: insertError } = await db.from("booking_page_hits").insert({ key });
  if (insertError) console.error("[booking] rate limit not recorded", insertError.message);
  return true;
}

const cleanName = (v: unknown) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
/** Digits, spaces and the usual phone punctuation only; seven to fifteen digits. */
export function cleanPhone(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const phone = v.replace(/\s+/g, " ").trim();
  if (phone.length > PHONE_MAX || !/^[+\d][\d\s().-]*$/.test(phone)) return null;
  const digits = phone.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15 ? phone : null;
}

/** Books the lead's visit, or moves the one already booked. */
export async function bookVisit(token: string, input: BookInput): Promise<BookingResult> {
  const now = new Date();
  const name = cleanName(input?.name);
  const phone = cleanPhone(input?.phone);
  if (!name) return { ok: false, error: C.errors.name };
  if (name.length > NAME_MAX) return { ok: false, error: C.errors.nameLong };
  if (!phone) return { ok: false, error: C.errors.phone };
  try {
    const loaded = await loadContext(token, now);
    if (!loaded.ok) return { ok: false, error: loaded.reason === "invalid" ? C.errors.invalid : C.errors.closed };
    const { ctx } = loaded;
    if (!ctx.open) return { ok: false, error: C.errors.closed };
    if (!(await underRateLimit(ctx.admin, token, now))) return { ok: false, error: C.errors.rateLimited };
    const visitType = typeof input.visitType === "string" ? input.visitType.trim() : "";
    if (!ctx.settings.visitTypes.includes(visitType)) return { ok: false, error: C.errors.visitType };

    const others = ctx.taken.filter((b) => b.id !== ctx.current?.id);
    const slot = findSlot(input.start, ctx.settings, now, others);
    if (!slot) return { ok: false, error: findSlot(input.start, ctx.settings, now, []) ? C.errors.taken : C.errors.slot };

    const tz = ctx.settings.timeZone;
    const row = {
      title: fill(C.crm.eventTitle, { visitType, name }).slice(0, 200),
      starts_at: slot.start,
      ends_at: slot.end,
      all_day: false,
      location: ctx.settings.address.replace(/\s*\n\s*/g, ", "),
      notes: fill(C.crm.eventNotes, { phone, vehicle: ctx.vehicle || "-" }),
      lead_id: ctx.lead.id,
      intake_endpoint_id: ctx.endpoint.id,
      visit_type: visitType,
      booked_name: name,
      booked_phone: phone,
    };
    const db = untyped(ctx.admin);
    const changing = Boolean(ctx.current);
    const write = ctx.current
      ? await db.from("calendar_events").update(row).eq("id", ctx.current.id).select("id").single()
      : await db.from("calendar_events").insert({ ...row, created_by: SENT_BY }).select("id").single();
    if (write.error?.code === UNIQUE_VIOLATION) return { ok: false, error: C.errors.taken };
    if (write.error) throw write.error;
    const eventId = (write.data as { id: string }).id;

    const when = `${shortDate(slot.start, tz)}, ${timeLabel(slot.start, tz)}`;
    await moveLead(ctx, {
      nextAction: fill(C.crm.nextAction, { date: when }),
      statusReason: fill(C.crm.statusReason, { date: shortDate(slot.start, tz) }),
      followUpOn: slot.date,
      note: fill(changing ? C.crm.noteChanged : C.crm.note, { visitType: visitType.toLowerCase(), when }),
      phone,
    });
    await logActivity({ entityType: "lead", entityId: ctx.lead.id, entityLabel: ctx.lead.business_name, action: "updated", detail: changing ? C.crm.activityChanged : C.crm.activityBooked }, ctx.admin);
    const emailSent = await emailBuyer(ctx, changing ? "changed" : "booked", { eventId, start: slot.start, end: slot.end, visitType, name });
    return { ok: true, emailSent };
  } catch (err) {
    console.error("[booking] not booked", err instanceof Error ? err.message : err);
    return { ok: false, error: C.errors.failed };
  }
}

/** Cancels the lead's next visit. Works even after booking was turned off, so nobody is stuck with a visit. */
export async function cancelVisit(token: string): Promise<BookingResult> {
  const now = new Date();
  try {
    const loaded = await loadContext(token, now);
    if (!loaded.ok) return { ok: false, error: loaded.reason === "invalid" ? C.errors.invalid : C.errors.closed };
    const { ctx } = loaded;
    if (!ctx.current) return { ok: false, error: C.errors.nothingToCancel };
    if (!(await underRateLimit(ctx.admin, token, now))) return { ok: false, error: C.errors.rateLimited };
    const current = ctx.current;
    const { error } = await untyped(ctx.admin).from("calendar_events").delete().eq("id", current.id);
    if (error) throw error;

    const tz = ctx.settings.timeZone;
    const visitType = current.visit_type || ctx.settings.visitTypes[0];
    await moveLead(ctx, {
      nextAction: C.crm.nextActionCancelled,
      statusReason: null,
      followUpOn: localParts(now.getTime(), tz).date,
      note: fill(C.crm.noteCancelled, { visitType: visitType.toLowerCase(), when: `${shortDate(current.starts_at, tz)}, ${timeLabel(current.starts_at, tz)}` }),
      phone: null,
    });
    await logActivity({ entityType: "lead", entityId: ctx.lead.id, entityLabel: ctx.lead.business_name, action: "updated", detail: C.crm.activityCancelled }, ctx.admin);
    const emailSent = await emailBuyer(ctx, "cancelled", { eventId: current.id, start: current.starts_at, end: current.ends_at, visitType, name: "" });
    return { ok: true, emailSent };
  } catch (err) {
    console.error("[booking] not cancelled", err instanceof Error ? err.message : err);
    return { ok: false, error: C.errors.failed };
  }
}

interface LeadMove {
  nextAction: string;
  /** Set only while the lead sits at "meeting" (the calendar trigger put it there). */
  statusReason: string | null;
  followUpOn: string;
  note: string;
  /** Filled in only when the lead had no phone. */
  phone: string | null;
}

/**
 * The lead moves forward with its visit: the next step names it and it is due on the day, so Today
 * shows it then. Runs after the calendar trigger (stamp_lead_meeting), which has already moved a new,
 * contacted or replied lead to "meeting"; this replaces the trigger's B2B "Send the proposal".
 */
async function moveLead(ctx: Context, move: LeadMove): Promise<void> {
  const db = untyped(ctx.admin);
  const { data, error: readError } = await db.from("leads").select("status, notes, phone").eq("id", ctx.lead.id).maybeSingle();
  if (readError) throw readError;
  const now = data as { status: string; notes: string; phone: string } | null;
  if (!now) return;
  const { error } = await db
    .from("leads")
    .update({
      next_action: move.nextAction,
      follow_up_on: move.followUpOn,
      follow_up_soft: false,
      notes: now.notes ? `${now.notes}\n\n${move.note}` : move.note,
      ...(move.statusReason && now.status === "meeting" && { status_reason: move.statusReason }),
      ...(move.phone && !now.phone?.trim() && { phone: move.phone }),
    })
    .eq("id", ctx.lead.id);
  if (error) throw error;
}

/** The buyer's confirmation, new time or cancellation, with the calendar invite. False when it didn't go. */
async function emailBuyer(ctx: Context, kind: BookingEmailKind, visit: { eventId: string; start: string; end: string; visitType: string; name: string }): Promise<boolean> {
  const to = (ctx.lead.email ?? "").trim().toLowerCase();
  const accountId = ctx.endpoint.send_account_id;
  const link = pageUrl(ctx.target);
  if (!to || !accountId || !link) return false;
  try {
    const { data: account, error } = await ctx.admin.from("email_accounts").select("address").eq("id", accountId).maybeSingle();
    if (error || !account) return false;
    const firstName = (visit.name || ctx.lead.contact_name || "").trim().split(" ")[0] ?? "";
    const { subject, body } = bookingEmail({
      kind,
      firstName,
      dealerName: ctx.dealerName,
      visitType: visit.visitType,
      start: visit.start,
      timeZone: ctx.settings.timeZone,
      vehicle: ctx.vehicle,
      address: ctx.settings.address,
      link,
    });
    const method = kind === "cancelled" ? "CANCEL" : "REQUEST";
    const ics = buildIcs({
      method,
      uid: `${visit.eventId}@${new URL(link).host}`,
      sequence: Math.floor(Date.now() / 1000),
      start: visit.start,
      end: visit.end,
      summary: fill(C.email.icsSummary, { visitType: visit.visitType, dealer: ctx.dealerName }),
      description: fill(C.email.icsDescription, { link }),
      location: ctx.settings.address,
      organizerName: ctx.dealerName,
      organizerEmail: account.address,
      attendeeEmail: to,
      attendeeName: visit.name || ctx.lead.contact_name || "",
      stamp: new Date(),
    });
    const sent = await sendEmail({
      accountId,
      to,
      subject,
      body,
      leadId: ctx.lead.id,
      includeSignature: false,
      sentBy: SENT_BY,
      inbound: true,
      generatedFiles: [{ filename: kind === "cancelled" ? "cancelled.ics" : "visit.ics", content: Buffer.from(ics, "utf8"), contentType: `text/calendar; method=${method}; charset=UTF-8` }],
    });
    if (!sent.ok) console.error("[booking] email not sent", ctx.lead.id, sent.error);
    return sent.ok;
  } catch (err) {
    console.error("[booking] email not sent", ctx.lead.id, err instanceof Error ? err.message : err);
    return false;
  }
}
