import "server-only";
import { createServerSupabaseClient } from "@/lib/supabase/server";

/**
 * The signed-in person, when they are on the CRM allowlist; otherwise null. Asks the database the
 * same question the proxy does (is_crm_user), as the person themselves, so it also works on a
 * deployment with no service key (the client demo). Server actions call this first: the proxy
 * guards pages, and an action must not lean on that alone.
 */
export async function currentTeamMember(): Promise<{ id: string; email: string } | null> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user?.email) return null;
  const { data: allowed, error } = await supabase.rpc("is_crm_user");
  if (error || allowed !== true) return null;
  return { id: user.id, email: user.email.toLowerCase() };
}
