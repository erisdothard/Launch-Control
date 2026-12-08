import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStoreClient, type StoreClient } from "./db";

// Lead intake points (migration 20261208000003_lead_intake.sql): one secret URL per dealer or source,
// /api/leads/intake/<token>. Read and written as the signed-in team (RLS: crm team full access).
// The tables aren't in the generated Database type yet, hence the untyped client.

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
}

export const INTAKE_LABEL_MAX = 120;
export const INTAKE_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

interface EndpointRow {
  id: string;
  label: string;
  token: string;
  active: boolean;
  created_at: string;
}

const untyped = (c: StoreClient) => c as unknown as SupabaseClient;

export async function getIntakeEndpoints(client?: StoreClient): Promise<IntakeEndpoint[]> {
  const db = untyped(await getStoreClient(client));
  const { data, error } = await db.from("lead_intake_endpoints").select("id, label, token, active, created_at").order("created_at", { ascending: true });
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
    return { id: r.id, label: r.label, token: r.token, active: r.active, createdAt: r.created_at, received: s?.received ?? 0, failed: s?.failed ?? 0, lastReceivedAt: s?.last ?? null };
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
