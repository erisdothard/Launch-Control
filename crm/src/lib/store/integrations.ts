import { getStoreClient, type StoreClient } from "./db";
import { getEmailAccounts, type EmailAccount } from "./messages";

// What the Integrations page shows: only connections the CRM already keeps a record of. The sending
// addresses (email_accounts) and the background worker's last check-in (worker_heartbeats, the row
// the worker writes on every pass). Nothing is invented: if a record can't be read, it is null.

export interface IntegrationsData {
  accounts: EmailAccount[];
  /** When the background worker last checked in, or null when that isn't recorded here. */
  workerLastSeen: string | null;
}

async function workerLastSeen(client: StoreClient): Promise<string | null> {
  const { data, error } = await client.from("worker_heartbeats").select("beat_at").eq("name", "automation").maybeSingle();
  // The demo keeps no worker record; a missing table or row both mean "not recorded".
  if (error || !data) return null;
  return data.beat_at;
}

export async function getIntegrations(client?: StoreClient): Promise<IntegrationsData> {
  const supabase = await getStoreClient(client);
  const [accounts, lastSeen] = await Promise.all([getEmailAccounts(supabase), workerLastSeen(supabase)]);
  return { accounts, workerLastSeen: lastSeen };
}
