// Sending limits and sending health, read and written in one place: the team's sending hours, each
// address's daily limit and gradual increase, the Outreach Writer's batch size and standing note,
// and what the safety checks last found. The columns arrive with migrations 20261205000011 and
// 20261205000012; every read here falls back to the value the code used before they were settings,
// so the sender behaves the same whether or not the migration has been applied yet.
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStoreClient, type StoreClient } from "./db";
import { cleanSendWindow, SEND_WINDOW, type SendWindow } from "@/lib/email/sendWindow";
import { capForDay, DEFAULT_MAILBOX_LIMITS, mailboxLimits, type MailboxLimits } from "@/lib/email/mailboxCap";
import { dnsStatus, haltReasons, type DnsStatus, type HealthCounts } from "@/lib/agents/sendingStatus";
import { HALT_KEY } from "@/lib/agents/halt";
import { isDemoMode } from "@/lib/demo/mode";
import { teamTodayISO } from "@/lib/leads/followUp";

/** The new columns and the worker's tables are not in the generated Database type; this keeps the cast in one place. */
function untyped(client: StoreClient): SupabaseClient {
  return client as unknown as SupabaseClient;
}

export const DEFAULT_SYNC_LOOKBACK_DAYS = 30;
export const DEFAULT_BATCH_MAX_LEADS = 20;
export const MAX_BATCH_MAX_LEADS = 50;
export const MAX_BATCH_NOTE = 2000;

export interface SendSettings {
  /** Weekday hours campaign email goes out, team time. */
  window: SendWindow;
  /** How far back a newly connected mailbox is read, in days. */
  syncLookbackDays: number;
  /** The most emails the Outreach Writer drafts in one batch. */
  batchMaxLeads: number;
  /** The team's standing instructions and offer for the Outreach Writer. */
  batchNote: string;
}

export const DEFAULT_SEND_SETTINGS: SendSettings = {
  window: SEND_WINDOW,
  syncLookbackDays: DEFAULT_SYNC_LOOKBACK_DAYS,
  batchMaxLeads: DEFAULT_BATCH_MAX_LEADS,
  batchNote: "",
};

const int = (v: unknown, min: number, max: number, fallback: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : fallback);

/** A stored automation_settings row as send settings; anything missing keeps its default. */
export function sendSettingsFromRow(row: Record<string, unknown> | null | undefined): SendSettings {
  const r = row ?? {};
  return {
    window: cleanSendWindow(r.send_window_start_hour, r.send_window_end_hour),
    syncLookbackDays: int(r.mailbox_sync_lookback_days, 1, 365, DEFAULT_SYNC_LOOKBACK_DAYS),
    batchMaxLeads: int(r.agent_batch_max_leads, 1, MAX_BATCH_MAX_LEADS, DEFAULT_BATCH_MAX_LEADS),
    batchNote: typeof r.agent_batch_note === "string" ? r.agent_batch_note : "",
  };
}

/**
 * The team's send settings. Never throws: a row that can't be read gives the defaults, which are
 * the hours and sizes the sender used before these were settings.
 */
export async function getSendSettings(client?: StoreClient): Promise<SendSettings> {
  try {
    const supabase = await getStoreClient(client);
    const { data, error } = await untyped(supabase).from("automation_settings").select("*").eq("id", true).maybeSingle();
    if (error) return DEFAULT_SEND_SETTINGS;
    return sendSettingsFromRow(data as Record<string, unknown> | null);
  } catch {
    return DEFAULT_SEND_SETTINGS;
  }
}

export async function updateSendSettings(patch: Partial<SendSettings>, client?: StoreClient): Promise<void> {
  const supabase = await getStoreClient(client);
  const row: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (patch.window) {
    row.send_window_start_hour = patch.window.startHour;
    row.send_window_end_hour = patch.window.endHour;
  }
  if (patch.syncLookbackDays !== undefined) row.mailbox_sync_lookback_days = patch.syncLookbackDays;
  if (patch.batchMaxLeads !== undefined) row.agent_batch_max_leads = patch.batchMaxLeads;
  if (patch.batchNote !== undefined) row.agent_batch_note = patch.batchNote;
  const { error } = await untyped(supabase).from("automation_settings").update(row).eq("id", true);
  if (error) throw error;
}

/**
 * Every sending address's limits, by account id. Never throws: an address that can't be read gets
 * the default limit of 40 a day with no increase, which is what the sender used before.
 */
export async function getMailboxLimits(client?: StoreClient): Promise<Map<string, MailboxLimits>> {
  const out = new Map<string, MailboxLimits>();
  try {
    const supabase = await getStoreClient(client);
    const { data, error } = await untyped(supabase).from("email_accounts").select("*");
    if (error || !data) return out;
    for (const row of data as Record<string, unknown>[]) if (typeof row.id === "string") out.set(row.id, mailboxLimits(row));
  } catch {
    // Defaults below.
  }
  return out;
}

/** Today's limit for one address (the default when the address isn't in the map). */
export function capToday(limits: Map<string, MailboxLimits>, accountId: string | null | undefined, now = new Date()): number {
  return capForDay((accountId && limits.get(accountId)) || DEFAULT_MAILBOX_LIMITS, teamTodayISO(now));
}

export async function updateMailboxLimits(accountId: string, l: MailboxLimits, client?: StoreClient): Promise<boolean> {
  const supabase = await getStoreClient(client);
  const { data, error } = await untyped(supabase)
    .from("email_accounts")
    .update({ daily_cap: l.dailyCap, ramp_start: l.rampStart, ramp_step: l.rampStep, ramp_every_days: l.rampEveryDays, ramp_started_on: l.rampStartedOn })
    .eq("id", accountId)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

// --- sending health, for everyone ---------------------------------------------------------------------

export interface SendingStatus {
  /** The safety check has stopped all outgoing email. */
  halted: boolean;
  /** The stop switch could not be read, so nothing is being sent either. */
  haltUnknown: boolean;
  /** Why it stopped, as sentences; empty when the check didn't say. */
  haltReasons: string[];
  haltedAt: string | null;
  dns: DnsStatus;
}

const CLEAR: SendingStatus = { halted: false, haltUnknown: false, haltReasons: [], haltedAt: null, dns: dnsStatus(null) };

/**
 * Whether sending is stopped and how the domain's records look, for any signed-in CRM user. The
 * demo has neither table and never sends, so it is always clear. Never throws: this feeds a banner
 * on every page.
 */
export async function getSendingStatus(client?: StoreClient): Promise<SendingStatus> {
  if (isDemoMode()) return CLEAR;
  try {
    const supabase = untyped(await getStoreClient(client));
    const [flag, beat] = await Promise.all([
      supabase.from("system_flags").select("value, updated_at").eq("key", HALT_KEY).maybeSingle(),
      supabase.from("worker_heartbeats").select("detail").eq("name", "deliverability").maybeSingle(),
    ]);
    const dns = dnsStatus(beat.error ? null : beat.data?.detail);
    if (flag.error || !flag.data) return { ...CLEAR, halted: true, haltUnknown: true, dns };
    if (flag.data.value === false) return { ...CLEAR, dns };
    // The Guardian pass that set the stop carries the reasons.
    const { data: run } = await supabase.from("agent_runs").select("evidence, started_at").eq("agent", "guardian").eq("status", "halted").order("started_at", { ascending: false }).limit(20);
    const withReasons = (run ?? []).map((r) => haltReasons(r.evidence)).find((reasons) => reasons.length > 0) ?? [];
    return { halted: true, haltUnknown: false, haltReasons: withReasons, haltedAt: typeof flag.data.updated_at === "string" ? flag.data.updated_at : null, dns };
  } catch {
    return { ...CLEAR, halted: true, haltUnknown: true };
  }
}

const DAY_MS = 86_400_000;
export const HEALTH_DAYS = 30;

/** Sends, bounces and unsubscribes over the last HEALTH_DAYS days: the numbers behind "is email landing". */
export async function getSendingHealth(client?: StoreClient, now = new Date()): Promise<HealthCounts | null> {
  try {
    const supabase = await getStoreClient(client);
    const since = new Date(now.getTime() - HEALTH_DAYS * DAY_MS).toISOString();
    const [sends, bounces, optOuts] = await Promise.all([
      supabase.from("email_messages").select("id", { count: "exact", head: true }).eq("direction", "out").in("status", ["sent", "failed"]).gte("created_at", since),
      supabase.from("email_suppressions").select("email", { count: "exact", head: true }).eq("reason", "bounce").gte("created_at", since),
      supabase.from("email_suppressions").select("email", { count: "exact", head: true }).eq("reason", "opt_out").gte("created_at", since),
    ]);
    if (sends.error || bounces.error || optOuts.error) return null;
    return { sends: sends.count ?? 0, bounces: bounces.count ?? 0, unsubscribes: optOuts.count ?? 0 };
  } catch {
    return null;
  }
}
