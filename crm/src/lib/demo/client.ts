import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { demoDbOptions, demoLogin, isDemoMode } from "./mode";
import { pickAdminClient } from "./gate";

export type AdminClient = NonNullable<ReturnType<typeof createServiceRoleClient>>;

/**
 * The service-role client, exactly as createServiceRoleClient() gives it. Only on the client demo,
 * which has no service key by design, it is the signed-in demo visitor's own client instead: the
 * demo schema's row rules let demo.crm_users write demo data, and nothing else. A live deployment
 * without the key still gets null, so every caller refuses as before.
 */
export async function adminOrDemoClient(): Promise<AdminClient | null> {
  return pickAdminClient<AdminClient>(createServiceRoleClient(), isDemoMode(), async () => (await createServerSupabaseClient()) as unknown as AdminClient);
}

/**
 * For demo work with no browser session (the daily reset cron): the service role when there is
 * one, else a client signed in as the demo user (DEMO_LOGIN_EMAIL / DEMO_LOGIN_PASSWORD), the way
 * the proxy signs a visitor in. Null outside the demo, or when neither is configured.
 */
export async function demoCronClient(): Promise<AdminClient | null> {
  return pickAdminClient<AdminClient>(createServiceRoleClient(), isDemoMode(), async () => {
    const login = demoLogin();
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!login || !url || !anon) return null;
    const client = createClient<Database>(url, anon, { ...demoDbOptions(), auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await client.auth.signInWithPassword(login);
    return error ? null : (client as AdminClient);
  });
}
