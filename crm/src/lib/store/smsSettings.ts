import type { SupabaseClient } from "@supabase/supabase-js";
import { getStoreClient, type StoreClient } from "./db";

// Each intake point's Texting settings (migration 20261208000006), read and written as the signed-in
// team. Kept apart from leadIntake.ts so the intake list still works before this migration is applied:
// getIntakeSmsSettings answers null then, and Settings says the update is needed.

export interface IntakeSmsSettings {
  enabled: boolean;
  subaccountSid: string;
  fromNumber: string;
  messagingServiceSid: string;
  privacyUrl: string;
  termsUrl: string;
}

export type IntakeSmsInput = Omit<IntakeSmsSettings, "enabled">;

interface Row {
  id: string;
  dealer_name: string | null;
  sms_enabled: boolean | null;
  twilio_subaccount_sid: string | null;
  sms_from_number: string | null;
  sms_messaging_service_sid: string | null;
  sms_privacy_url: string | null;
  sms_terms_url: string | null;
}

const COLUMNS = "id, dealer_name, sms_enabled, twilio_subaccount_sid, sms_from_number, sms_messaging_service_sid, sms_privacy_url, sms_terms_url";
const untyped = (c: StoreClient) => c as unknown as SupabaseClient;
const missingColumn = (e: { code?: string | null }) => e.code === "42703" || e.code === "PGRST204";

const toSettings = (r: Row): IntakeSmsSettings => ({
  enabled: r.sms_enabled === true,
  subaccountSid: r.twilio_subaccount_sid ?? "",
  fromNumber: r.sms_from_number ?? "",
  messagingServiceSid: r.sms_messaging_service_sid ?? "",
  privacyUrl: r.sms_privacy_url ?? "",
  termsUrl: r.sms_terms_url ?? "",
});

/** Every intake point's texting settings by id; null when the texting migration isn't applied. */
export async function getIntakeSmsSettings(client?: StoreClient): Promise<Map<string, IntakeSmsSettings> | null> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db.from("lead_intake_endpoints").select(COLUMNS);
  if (error) {
    if (missingColumn(error)) return null;
    throw error;
  }
  return new Map(((data ?? []) as Row[]).map((r) => [r.id, toSettings(r)]));
}

/** One intake point's texting settings and dealer name; null when no such row. */
export async function getIntakeSmsState(id: string, client?: StoreClient): Promise<{ sms: IntakeSmsSettings; dealerName: string } | null> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db.from("lead_intake_endpoints").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const r = data as Row;
  return { sms: toSettings(r), dealerName: (r.dealer_name ?? "").trim() };
}

/** Texting on or off. False when no such row. */
export async function setIntakeSmsEnabled(id: string, enabled: boolean, client?: StoreClient): Promise<boolean> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db.from("lead_intake_endpoints").update({ sms_enabled: enabled }).eq("id", id).select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Saves the texting settings, already checked. False when no such row. */
export async function updateIntakeSmsSettings(id: string, s: IntakeSmsInput, extra: { disable?: boolean } = {}, client?: StoreClient): Promise<boolean> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db
    .from("lead_intake_endpoints")
    .update({
      twilio_subaccount_sid: s.subaccountSid || null,
      sms_from_number: s.fromNumber || null,
      sms_messaging_service_sid: s.messagingServiceSid || null,
      sms_privacy_url: s.privacyUrl || null,
      sms_terms_url: s.termsUrl || null,
      ...(extra.disable && { sms_enabled: false }),
    })
    .eq("id", id)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}
