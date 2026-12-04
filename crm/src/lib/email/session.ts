import "server-only";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo/mode";
import { resolveCrmUser } from "@/lib/demo/gate";

/**
 * The signed-in user's email when they are on the CRM allowlist, else null.
 * Live: the allowlist is read with the service role, and without the key nobody passes.
 * Demo (no service key by design): demo.is_crm_user() is asked as the signed-in demo visitor.
 * The rule itself is resolveCrmUser (lib/demo/gate.ts), tested in gate.test.mjs.
 */
export async function currentCrmUserEmail(): Promise<string | null> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const admin = createServiceRoleClient();
  return resolveCrmUser({
    demo: isDemoMode(),
    email: user?.email,
    allowlisted: admin
      ? async (email) => {
          const { data } = await admin.from("crm_users").select("email").eq("email", email).maybeSingle();
          return Boolean(data);
        }
      : null,
    demoAllowlisted: async () => {
      // The cookie client already points at the demo schema (demoDbOptions): this is demo.is_crm_user().
      const { data, error } = await supabase.rpc("is_crm_user");
      return !error && data === true;
    },
  });
}
