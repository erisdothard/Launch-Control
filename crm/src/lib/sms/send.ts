import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isDemoMode } from "@/lib/demo/mode";
import { outboundHalt } from "@/lib/agents/halt";
import { checkText, prepareManualText, smsGate, toE164, type GateCode, type SendKind } from "./core";
import { quietHoursCheck } from "./quietHours";
import { twilioEnv, twilioSendMessage, TWILIO_UNSUBSCRIBED } from "./twilio";

// Every text the CRM sends goes through sendSms (dealer product, step 4). It reads the facts the gate
// in core.ts needs (the intake point's Texting settings, the server's Twilio keys, Guardian's halt,
// consent on file, the recipient's local time, texts in the last 24 hours), refuses with a reason a
// person can act on, and records every text it sends in sms_messages (migration 20261208000006).
// Callers: the instant reply (lib/leads/instantReply.ts), the lead page's text box, and the inbound
// webhook's opt-out confirmation and HELP reply. Runs with whichever client the caller has: the
// service role for the webhook and the instant reply, the signed-in team for the lead page (consent
// is readable by the team; only the server writes it).

// The client may be typed for `public`; these tables aren't in the generated types yet.
type AnyDb = unknown;
const untyped = (db: AnyDb) => db as SupabaseClient;

const DAY_MS = 24 * 60 * 60 * 1000;
const UNIQUE_VIOLATION = "23505";

export interface SmsEndpoint {
  id: string;
  active: boolean;
  enabled: boolean;
  dealerName: string;
  subaccountSid: string | null;
  fromNumber: string | null;
  messagingServiceSid: string | null;
  privacyUrl: string | null;
  termsUrl: string | null;
}

export const SMS_ENDPOINT_COLUMNS =
  "id, active, dealer_name, sms_enabled, twilio_subaccount_sid, sms_from_number, sms_messaging_service_sid, sms_privacy_url, sms_terms_url";

export interface SmsEndpointRow {
  id: string;
  active: boolean;
  dealer_name: string | null;
  sms_enabled: boolean | null;
  twilio_subaccount_sid: string | null;
  sms_from_number: string | null;
  sms_messaging_service_sid: string | null;
  sms_privacy_url: string | null;
  sms_terms_url: string | null;
}

export const toSmsEndpoint = (r: SmsEndpointRow): SmsEndpoint => ({
  id: r.id,
  active: r.active,
  enabled: r.sms_enabled === true,
  dealerName: (r.dealer_name ?? "").trim(),
  subaccountSid: r.twilio_subaccount_sid,
  fromNumber: r.sms_from_number,
  messagingServiceSid: r.sms_messaging_service_sid,
  privacyUrl: r.sms_privacy_url,
  termsUrl: r.sms_terms_url,
});

/** One intake point's texting settings; null when it's gone or the texting migration isn't applied. */
export async function loadSmsEndpoint(db: AnyDb, endpointId: string): Promise<SmsEndpoint | null> {
  const { data, error } = await untyped(db).from("lead_intake_endpoints").select(SMS_ENDPOINT_COLUMNS).eq("id", endpointId).maybeSingle();
  if (error) {
    if (error.code === "42703" || error.code === "PGRST204") return null;
    throw error;
  }
  return data ? toSmsEndpoint(data as SmsEndpointRow) : null;
}

/** The intake point that owns a Twilio number (or Messaging Service), for an inbound text. */
export async function endpointForNumber(db: AnyDb, to: string, messagingServiceSid: string): Promise<SmsEndpoint | null> {
  const table = () => untyped(db).from("lead_intake_endpoints").select(SMS_ENDPOINT_COLUMNS);
  const byNumber = await table().eq("sms_from_number", to).order("created_at", { ascending: true }).limit(1);
  if (byNumber.error) throw byNumber.error;
  if (byNumber.data?.length) return toSmsEndpoint(byNumber.data[0] as SmsEndpointRow);
  if (!messagingServiceSid) return null;
  const byService = await table().eq("sms_messaging_service_sid", messagingServiceSid).order("created_at", { ascending: true }).limit(1);
  if (byService.error) throw byService.error;
  return byService.data?.length ? toSmsEndpoint(byService.data[0] as SmsEndpointRow) : null;
}

/** The dealer subaccounts in use (a webhook from one of their numbers is signed with its own token). */
export async function subaccountsInUse(db: AnyDb): Promise<string[]> {
  const { data, error } = await untyped(db).from("lead_intake_endpoints").select("twilio_subaccount_sid").not("twilio_subaccount_sid", "is", null);
  if (error) return [];
  return [...new Set(((data ?? []) as { twilio_subaccount_sid: string }[]).map((r) => r.twilio_subaccount_sid))];
}

/** The intake point a lead's texts go through: its last text's, else the one its lead arrived on. */
export async function endpointIdForLead(db: AnyDb, leadId: string): Promise<string | null> {
  const last = await untyped(db).from("sms_messages").select("endpoint_id").eq("lead_id", leadId).not("endpoint_id", "is", null).order("created_at", { ascending: false }).limit(1);
  if (!last.error && last.data?.length) return (last.data[0] as { endpoint_id: string }).endpoint_id;
  const arrived = await untyped(db).from("inbound_leads").select("endpoint_id").eq("lead_id", leadId).not("endpoint_id", "is", null).order("received_at", { ascending: false }).limit(1);
  if (arrived.error) throw arrived.error;
  return arrived.data?.length ? (arrived.data[0] as { endpoint_id: string }).endpoint_id : null;
}

// --- Consent -----------------------------------------------------------------------------------------

export type ConsentSource = "web_form" | "booking_page" | "lead_source" | "texted_first" | "inquiry_api";

export interface ConsentRecord {
  phone: string;
  endpointId: string | null;
  leadId: string | null;
  source: ConsentSource;
  wording: string;
  formVersion?: string | null;
  ip?: string | null;
}

/** Whether a live consent is on file for this number and dealer. */
export async function hasLiveConsent(db: AnyDb, phone: string, endpointId: string): Promise<boolean> {
  const { data, error } = await untyped(db).from("sms_consent").select("id").eq("phone", phone).eq("endpoint_id", endpointId).is("revoked_at", null).limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Whether this number ever opted out of this dealer (a later inbound text doesn't restore consent). */
export async function everRevoked(db: AnyDb, phone: string, endpointId: string): Promise<boolean> {
  const { data, error } = await untyped(db).from("sms_consent").select("id").eq("phone", phone).eq("endpoint_id", endpointId).not("revoked_at", "is", null).limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * Records a consent with its evidence. Needs a service-role client (the team can only read). A live
 * consent already on file for the number and dealer stays as it is (the first proof is kept).
 * Returns whether one is on file afterwards.
 */
export async function recordConsent(db: AnyDb, c: ConsentRecord): Promise<boolean> {
  const phone = toE164(c.phone);
  if (!phone) return false;
  const { error } = await untyped(db).from("sms_consent").insert({
    phone,
    endpoint_id: c.endpointId,
    lead_id: c.leadId,
    source: c.source,
    wording: c.wording.slice(0, 2000),
    form_version: c.formVersion ?? null,
    ip: c.ip ? c.ip.slice(0, 64) : null,
  });
  if (error && error.code !== UNIQUE_VIOLATION) throw error;
  return true;
}

/** Revokes every live consent this number gave to these dealers (null: to every one). Returns how many. */
export async function revokeConsent(db: AnyDb, phone: string, endpointIds: string[] | null, word: string): Promise<number> {
  let q = untyped(db).from("sms_consent").update({ revoked_at: new Date().toISOString(), revoked_word: word.slice(0, 160) }).eq("phone", phone).is("revoked_at", null);
  if (endpointIds) q = q.in("endpoint_id", endpointIds);
  const { data, error } = await q.select("id");
  if (error) throw error;
  return (data ?? []).length;
}

// --- Sending ------------------------------------------------------------------------------------------

export interface SendSmsInput {
  endpointId: string;
  leadId: string | null;
  to: string;
  body: string;
  kind: SendKind;
  /** Who sent it: a team member's email, or the automation's name. */
  sentBy: string;
  /** The person's state when the caller knows it (a lead's address); else the lead record's. */
  state?: string | null;
}

export type SendSmsResult =
  | { ok: true; id: string; sid: string; body: string }
  | { ok: false; code: GateCode | "bad_number" | "content" | "no_endpoint" | "provider" | "unsubscribed"; reason: string };

async function recentTexts(db: AnyDb, to: string, endpointId: string, kind: SendKind, now: Date) {
  const since = new Date(now.getTime() - DAY_MS).toISOString();
  const [out, inbound, ever] = await Promise.all([
    untyped(db).from("sms_messages").select("id", { count: "exact", head: true }).eq("direction", "out").eq("to_number", to).in("kind", ["automated", "manual"]).neq("status", "failed").gte("created_at", since),
    untyped(db).from("sms_messages").select("id", { count: "exact", head: true }).eq("direction", "in").eq("from_number", to).eq("endpoint_id", endpointId).gte("created_at", since),
    // "First": no automated text from this dealer yet (for an automated one, which must then say it's
    // automated), or no automated or manual one (for a person's, which then gets the name and STOP).
    untyped(db)
      .from("sms_messages")
      .select("id", { count: "exact", head: true })
      .eq("direction", "out")
      .eq("to_number", to)
      .eq("endpoint_id", endpointId)
      .in("kind", kind === "automated" ? ["automated"] : ["automated", "manual"])
      .not("provider_sid", "is", null),
  ]);
  for (const r of [out, inbound, ever]) if (r.error) throw r.error;
  return { sentLast24h: out.count ?? 0, theyTextedLast24h: (inbound.count ?? 0) > 0, first: (ever.count ?? 0) === 0 };
}

async function leadState(db: AnyDb, leadId: string | null): Promise<string | null> {
  if (!leadId) return null;
  const { data } = await untyped(db).from("leads").select("state").eq("id", leadId).maybeSingle();
  return (data as { state: string | null } | null)?.state ?? null;
}

/** Sends one text if every gate allows it, and records it. Never throws. */
export async function sendSms(db: AnyDb, input: SendSmsInput): Promise<SendSmsResult> {
  try {
    if (isDemoMode()) return { ok: false, code: "demo", reason: "The demo never sends texts." };
    const to = toE164(input.to);
    if (!to) return { ok: false, code: "bad_number", reason: "That isn't a US mobile number a text can go to." };
    const endpoint = await loadSmsEndpoint(db, input.endpointId);
    if (!endpoint) return { ok: false, code: "no_endpoint", reason: "The dealer's intake point is gone, or texting isn't set up in the database yet." };
    const env = twilioEnv();
    const now = new Date();
    const [halt, consent, recent, state] = await Promise.all([
      outboundHalt(db),
      hasLiveConsent(db, to, endpoint.id),
      recentTexts(db, to, endpoint.id, input.kind, now),
      input.state ? Promise.resolve(input.state) : leadState(db, input.leadId),
    ]);
    const gate = smsGate({
      kind: input.kind,
      demo: false,
      envReady: env.ok,
      enabled: endpoint.enabled && endpoint.active,
      hasFrom: Boolean(endpoint.fromNumber),
      halted: halt.halted ? { halted: true, message: halt.message } : { halted: false },
      consent,
      quietHours: quietHoursCheck(now, { phone: to, state }),
      sentLast24h: recent.sentLast24h,
      theyTextedLast24h: recent.theyTextedLast24h,
    });
    if (!gate.ok) return gate;
    if (!env.ok || !endpoint.fromNumber) return { ok: false, code: "env", reason: "Texting isn't set up on the server." };

    const dealer = endpoint.dealerName;
    const body = input.kind === "manual" ? prepareManualText(input.body, dealer, recent.first) : input.body.trim();
    const problems = checkText(body, { dealer, automated: input.kind === "automated", first: recent.first && (input.kind === "automated" || input.kind === "manual") });
    if (problems.length) return { ok: false, code: "content", reason: problems.join(" ") };

    // On file before it goes, so a send that dies halfway still shows (and still counts toward the cap).
    const { data: row, error: insertError } = await untyped(db)
      .from("sms_messages")
      .insert({ lead_id: input.leadId, endpoint_id: endpoint.id, direction: "out", kind: input.kind, from_number: endpoint.fromNumber, to_number: to, body, status: "sending", sent_by: input.sentBy.slice(0, 320) })
      .select("id")
      .single();
    if (insertError) throw insertError;
    const id = (row as { id: string }).id;

    const sent = await twilioSendMessage(env.env, {
      accountSid: endpoint.subaccountSid ?? env.env.accountSid,
      to,
      from: endpoint.fromNumber,
      messagingServiceSid: endpoint.messagingServiceSid,
      body,
    });
    const update = sent.ok
      ? { provider_sid: sent.sid, status: sent.status, updated_at: new Date().toISOString() }
      : { status: "failed", error: `${sent.code ? `${sent.code}: ` : ""}${sent.error}`.slice(0, 1000), updated_at: new Date().toISOString() };
    const { error: updateError } = await untyped(db).from("sms_messages").update(update).eq("id", id);
    if (updateError) console.error("[sms] outcome not recorded", id, updateError.message);
    if (!sent.ok) {
      if (sent.code === TWILIO_UNSUBSCRIBED) return { ok: false, code: "unsubscribed", reason: "This number replied STOP to the dealer's number, so Twilio won't deliver to it." };
      return { ok: false, code: "provider", reason: `Twilio didn't take it: ${sent.error}` };
    }
    return { ok: true, id, sid: sent.sid, body };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[sms] not sent", input.endpointId, message);
    return { ok: false, code: "provider", reason: `Not sent: ${message}` };
  }
}
