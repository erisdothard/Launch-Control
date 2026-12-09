import type { SupabaseClient } from "@supabase/supabase-js";
import { getStoreClient, type StoreClient } from "./db";
import { toE164 } from "@/lib/sms/core";
import { endpointIdForLead, loadSmsEndpoint } from "@/lib/sms/send";

// A lead's texts for the lead page (dealer product, step 4; migration 20261208000006): the thread,
// the dealer it goes through, and where consent stands for the lead's number. Read as the signed-in
// team (RLS). Null when the texting tables aren't there yet or the lead isn't a dealer lead.

export interface TextMessage {
  id: string;
  direction: "in" | "out";
  kind: string;
  body: string;
  status: string;
  error: string | null;
  sentBy: string | null;
  createdAt: string;
}

export interface LeadTexting {
  messages: TextMessage[];
  endpoint: { id: string; dealerName: string; enabled: boolean; fromNumber: string | null } | null;
  /** The lead's phone as E.164, or null when it has none a text can go to. */
  phone: string | null;
  consent: { source: string; at: string } | null;
  optedOut: { at: string; word: string | null } | null;
}

interface MessageRow {
  id: string;
  direction: "in" | "out";
  kind: string;
  body: string;
  status: string;
  error: string | null;
  sent_by: string | null;
  created_at: string;
}

const missingTable = (e: { code?: string | null }) => e.code === "42P01" || e.code === "PGRST205" || e.code === "42703" || e.code === "PGRST204";

export async function getLeadTexting(leadId: string, leadPhone: string, client?: StoreClient): Promise<LeadTexting | null> {
  const typed = await getStoreClient(client);
  const db = typed as unknown as SupabaseClient;
  const { data, error } = await db
    .from("sms_messages")
    .select("id, direction, kind, body, status, error, sent_by, created_at")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: true })
    .limit(300);
  if (error) {
    if (missingTable(error)) return null;
    throw error;
  }
  const messages = ((data ?? []) as MessageRow[]).map((r) => ({
    id: r.id,
    direction: r.direction,
    kind: r.kind,
    body: r.body,
    status: r.status,
    error: r.error,
    sentBy: r.sent_by,
    createdAt: r.created_at,
  }));
  const endpointId = await endpointIdForLead(db, leadId);
  const endpoint = endpointId ? await loadSmsEndpoint(db, endpointId) : null;
  if (!endpoint && messages.length === 0) return null;

  const phone = toE164(leadPhone);
  let consent: LeadTexting["consent"] = null;
  let optedOut: LeadTexting["optedOut"] = null;
  if (phone && endpoint) {
    const { data: rows, error: consentError } = await db
      .from("sms_consent")
      .select("source, consented_at, revoked_at, revoked_word")
      .eq("phone", phone)
      .eq("endpoint_id", endpoint.id)
      .order("consented_at", { ascending: false })
      .limit(20);
    if (consentError) throw consentError;
    const list = (rows ?? []) as { source: string; consented_at: string; revoked_at: string | null; revoked_word: string | null }[];
    const live = list.find((r) => !r.revoked_at);
    const revoked = list.find((r) => r.revoked_at);
    if (live) consent = { source: live.source, at: live.consented_at };
    else if (revoked?.revoked_at) optedOut = { at: revoked.revoked_at, word: revoked.revoked_word };
  }
  return {
    messages,
    endpoint: endpoint ? { id: endpoint.id, dealerName: endpoint.dealerName, enabled: endpoint.enabled && endpoint.active, fromNumber: endpoint.fromNumber } : null,
    phone,
    consent,
    optedOut,
  };
}
