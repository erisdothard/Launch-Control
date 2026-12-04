import "server-only";
import { cache } from "react";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { isAvatarPath } from "@/lib/profile/avatar";
import { parseUiPrefs, serializeUiPrefs, type UiPrefs } from "@/lib/prefs/uiPrefs";

// The people on the CRM (crm_users, the allowlist) with what each has chosen for themselves: their
// profile picture (avatar_path, migration 20261205000021_avatars.sql) and their interface choices
// (ui_prefs, migration 20261205000020_ui_prefs.sql). crm_users has no policies, so this runs with
// the service role like lib/store/theme.ts. A deployment without that key (the client demo), or a
// database where the two columns aren't there yet, reads as "nobody has chosen anything" and
// refuses writes with ok: false; nothing here can break a page.

export interface TeamMember {
  email: string;
  /** When they were given access. */
  addedAt: string;
  avatarPath: string | null;
  prefs: UiPrefs;
}

/**
 * Everyone with access, oldest first. Null when this deployment can't read the list.
 * Read once per request however many callers ask (the layout and the page both do).
 */
export const getTeam = cache(loadTeam);

async function loadTeam(): Promise<TeamMember[] | null> {
  const admin = createServiceRoleClient();
  if (!admin) return null;
  // select("*"): avatar_path and ui_prefs aren't in the generated types until the lead regenerates them.
  const { data, error } = await admin.from("crm_users").select("*").order("created_at", { ascending: true });
  if (error || !data) return null;
  return data.map((row) => {
    const r = row as Record<string, unknown>;
    return {
      email: String(r.email ?? ""),
      addedAt: String(r.created_at ?? ""),
      avatarPath: isAvatarPath(r.avatar_path) ? r.avatar_path : null,
      prefs: parseUiPrefs(r.ui_prefs),
    };
  });
}

export function memberOf(team: TeamMember[] | null, email: string | null | undefined): TeamMember | null {
  const wanted = email?.trim().toLowerCase();
  return (wanted && team?.find((m) => m.email === wanted)) || null;
}

/** Sets or clears one person's picture. The path has already been checked by the caller. */
export async function setAvatarPath(email: string, path: string | null): Promise<{ ok: boolean }> {
  const admin = createServiceRoleClient();
  if (!admin || (path !== null && !isAvatarPath(path))) return { ok: false };
  const { data, error } = await admin
    .from("crm_users")
    .update({ avatar_path: path } as never)
    .eq("email", email.toLowerCase())
    .select("email");
  return { ok: !error && (data?.length ?? 0) === 1 };
}

/**
 * Changes one person's saved interface choices: reads the current value, applies `change`, writes
 * the result. Two people share this CRM and each only writes their own row, so read-then-write is
 * enough.
 */
export async function updateAccountPrefs(email: string, change: (current: UiPrefs) => UiPrefs): Promise<{ ok: boolean }> {
  const admin = createServiceRoleClient();
  if (!admin) return { ok: false };
  const address = email.toLowerCase();
  const read = await admin.from("crm_users").select("*").eq("email", address).maybeSingle();
  if (read.error || !read.data) return { ok: false };
  const next = serializeUiPrefs(change(parseUiPrefs((read.data as Record<string, unknown>).ui_prefs)));
  const { data, error } = await admin
    .from("crm_users")
    .update({ ui_prefs: next } as never)
    .eq("email", address)
    .select("email");
  return { ok: !error && (data?.length ?? 0) === 1 };
}
