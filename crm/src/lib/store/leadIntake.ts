import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BOOKING_DEFAULTS, hoursToJson, parseHours, type BookingSettings, type BookingSettingsInput } from "@/lib/booking/slots";
import { getStoreClient, type StoreClient } from "./db";

// Lead intake points (migration 20261208000003_lead_intake.sql): one secret URL per dealer or source,
// /api/leads/intake/<token>. Read and written as the signed-in team (RLS: crm team full access).
// The tables aren't in the generated Database type yet, hence the untyped client.
// The instant-reply settings on each point arrived with 20261208000004_instant_reply.sql
// (lib/leads/instantReply.ts reads them).

export interface IntakeEndpoint {
  id: string;
  label: string;
  token: string;
  active: boolean;
  createdAt: string;
  /** Leads that arrived through it, and when the last one did. */
  received: number;
  lastReceivedAt: string | null;
  /** Arrivals that couldn't be read into a lead. */
  failed: number;
  /** Instant reply: on sends the first reply at once, off leaves it as a draft in Today. */
  autoReply: boolean;
  dealerName: string;
  sendAccountId: string | null;
  replyNote: string;
  /** False until migration 20261208000004 is applied: the reply settings can't be read or saved. */
  replySettingsReady: boolean;
  /** Booking link settings (migration 20261208000005); the defaults until it is applied. */
  booking: BookingSettings;
  /** False until migration 20261208000005 is applied. */
  bookingReady: boolean;
}

export const INTAKE_LABEL_MAX = 120;
export const INTAKE_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
export const DEALER_NAME_MAX = 120;
export const REPLY_NOTE_MAX = 1000;

interface EndpointRow {
  id: string;
  label: string;
  token: string;
  active: boolean;
  created_at: string;
  auto_reply?: boolean | null;
  dealer_name?: string | null;
  send_account_id?: string | null;
  reply_note?: string | null;
  booking_enabled?: boolean | null;
  booking_hours?: unknown;
  booking_slot_minutes?: number | null;
  booking_days_ahead?: number | null;
  booking_min_notice_minutes?: number | null;
  booking_timezone?: string | null;
  booking_visit_types?: string[] | null;
  booking_address?: string | null;
}

const BOOKING_COLUMNS =
  "booking_enabled, booking_hours, booking_slot_minutes, booking_days_ahead, booking_min_notice_minutes, booking_timezone, booking_visit_types, booking_address";

function bookingOf(r: EndpointRow): BookingSettings {
  return {
    enabled: r.booking_enabled === true,
    hours: r.booking_hours === undefined ? BOOKING_DEFAULTS.hours : parseHours(r.booking_hours),
    slotMinutes: r.booking_slot_minutes ?? BOOKING_DEFAULTS.slotMinutes,
    daysAhead: r.booking_days_ahead ?? BOOKING_DEFAULTS.daysAhead,
    minNoticeMinutes: r.booking_min_notice_minutes ?? BOOKING_DEFAULTS.minNoticeMinutes,
    timeZone: r.booking_timezone || BOOKING_DEFAULTS.timeZone,
    visitTypes: r.booking_visit_types?.length ? r.booking_visit_types : BOOKING_DEFAULTS.visitTypes,
    address: r.booking_address ?? "",
  };
}

const untyped = (c: StoreClient) => c as unknown as SupabaseClient;
const BASE_COLUMNS = "id, label, token, active, created_at";
const REPLY_COLUMNS = "auto_reply, dealer_name, send_account_id, reply_note";
/** Postgres undefined_column, or PostgREST not finding it: the reply migration isn't applied yet. */
const missingColumn = (e: { code?: string | null }) => e.code === "42703" || e.code === "PGRST204";

export async function getIntakeEndpoints(client?: StoreClient): Promise<IntakeEndpoint[]> {
  const db = untyped(await getStoreClient(client));
  const table = () => db.from("lead_intake_endpoints");
  let ready = true;
  let bookingReady = true;
  const first = await table().select(`${BASE_COLUMNS}, ${REPLY_COLUMNS}, ${BOOKING_COLUMNS}`).order("created_at", { ascending: true });
  let data: unknown[] | null = first.data;
  let error = first.error;
  // Ahead of the booking migration the reply settings still work; ahead of the reply migration the
  // intake URLs still list and work. Only the settings whose columns are missing wait.
  if (error && missingColumn(error)) {
    bookingReady = false;
    ({ data, error } = await table().select(`${BASE_COLUMNS}, ${REPLY_COLUMNS}`).order("created_at", { ascending: true }));
  }
  if (error && missingColumn(error)) {
    ready = false;
    ({ data, error } = await table().select(BASE_COLUMNS).order("created_at", { ascending: true }));
  }
  if (error) throw error;
  const rows = (data ?? []) as EndpointRow[];
  if (rows.length === 0) return [];
  // Recent arrivals only: enough to show "last lead" and a count without reading the whole log.
  const { data: log, error: logError } = await db
    .from("inbound_leads")
    .select("endpoint_id, received_at, lead_id, error")
    .in("endpoint_id", rows.map((r) => r.id))
    .order("received_at", { ascending: false })
    .limit(2000);
  if (logError) throw logError;
  const stats = new Map<string, { received: number; failed: number; last: string | null }>();
  for (const r of (log ?? []) as { endpoint_id: string; received_at: string; lead_id: string | null; error: string | null }[]) {
    const s = stats.get(r.endpoint_id) ?? { received: 0, failed: 0, last: null };
    stats.set(r.endpoint_id, {
      received: s.received + (r.lead_id ? 1 : 0),
      failed: s.failed + (r.error && !r.lead_id ? 1 : 0),
      last: s.last ?? r.received_at,
    });
  }
  return rows.map((r) => {
    const s = stats.get(r.id);
    return {
      id: r.id,
      label: r.label,
      token: r.token,
      active: r.active,
      createdAt: r.created_at,
      received: s?.received ?? 0,
      failed: s?.failed ?? 0,
      lastReceivedAt: s?.last ?? null,
      autoReply: r.auto_reply === true,
      dealerName: r.dealer_name ?? "",
      sendAccountId: r.send_account_id ?? null,
      replyNote: r.reply_note ?? "",
      replySettingsReady: ready,
      booking: bookingOf(r),
      bookingReady,
    };
  });
}

export async function createIntakeEndpoint(label: string, createdBy: string, client?: StoreClient): Promise<{ id: string; token: string }> {
  const db = untyped(await getStoreClient(client));
  // 32 random bytes -> 43 URL-safe characters: the whole secret is the URL.
  const token = randomBytes(32).toString("base64url");
  const { data, error } = await db
    .from("lead_intake_endpoints")
    .insert({ label: label.trim().slice(0, INTAKE_LABEL_MAX), token, created_by: createdBy })
    .select("id, token")
    .single();
  if (error) throw error;
  return data as { id: string; token: string };
}

/** Turns an intake URL off (sources posting to it get a 404) or back on. False when no such row. */
export async function setIntakeEndpointActive(id: string, active: boolean, client?: StoreClient): Promise<boolean> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db.from("lead_intake_endpoints").update({ active }).eq("id", id).select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

export interface IntakeReplySettings {
  autoReply: boolean;
  dealerName: string;
  sendAccountId: string | null;
  replyNote: string;
}

/** The reply settings of one intake point, as stored. Null when no such row. */
export async function getIntakeReplySettings(id: string, client?: StoreClient): Promise<IntakeReplySettings | null> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db.from("lead_intake_endpoints").select(`id, ${REPLY_COLUMNS}`).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const r = data as EndpointRow;
  return { autoReply: r.auto_reply === true, dealerName: r.dealer_name ?? "", sendAccountId: r.send_account_id ?? null, replyNote: r.reply_note ?? "" };
}

/** Saves some of an intake point's reply settings. False when no such row. */
export async function updateIntakeReplySettings(id: string, patch: Partial<IntakeReplySettings>, client?: StoreClient): Promise<boolean> {
  const db = untyped(await getStoreClient(client));
  const row = {
    ...(patch.autoReply !== undefined && { auto_reply: patch.autoReply }),
    ...(patch.dealerName !== undefined && { dealer_name: patch.dealerName.trim() || null }),
    ...(patch.sendAccountId !== undefined && { send_account_id: patch.sendAccountId }),
    ...(patch.replyNote !== undefined && { reply_note: patch.replyNote.trim() || null }),
  };
  const { data, error } = await db.from("lead_intake_endpoints").update(row).eq("id", id).select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** The booking settings of one intake point, with what turning booking on needs. Null when no such row. */
export async function getIntakeBookingState(
  id: string,
  client?: StoreClient,
): Promise<{ booking: BookingSettings; dealerName: string; sendAccountId: string | null } | null> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db.from("lead_intake_endpoints").select(`id, dealer_name, send_account_id, ${BOOKING_COLUMNS}`).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const r = data as EndpointRow;
  return { booking: bookingOf(r), dealerName: r.dealer_name ?? "", sendAccountId: r.send_account_id ?? null };
}

/** Booking link on or off. False when no such row. */
export async function setIntakeBookingEnabled(id: string, enabled: boolean, client?: StoreClient): Promise<boolean> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db.from("lead_intake_endpoints").update({ booking_enabled: enabled }).eq("id", id).select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Saves an intake point's booking settings, already checked (lib/booking/slots.ts validateBookingSettings). */
export async function updateIntakeBookingSettings(id: string, s: BookingSettingsInput, client?: StoreClient): Promise<boolean> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db
    .from("lead_intake_endpoints")
    .update({
      booking_hours: hoursToJson(s.hours),
      booking_slot_minutes: s.slotMinutes,
      booking_days_ahead: s.daysAhead,
      booking_min_notice_minutes: s.minNoticeMinutes,
      booking_timezone: s.timeZone,
      booking_visit_types: s.visitTypes,
      booking_address: s.address || null,
    })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}
