"use server";

import { revalidatePath } from "next/cache";
import { currentTeamMember } from "@/lib/auth/member";
import { isDemoMode } from "@/lib/demo/mode";
import { isNavLayout } from "@/lib/prefs/uiPrefs";
import { AVATAR_BUCKET, AVATAR_MAX_BYTES, avatarPath, avatarUrl, checkAvatarUpload } from "@/lib/profile/avatar";
import { saveNavLayout, type SavedWhere } from "@/lib/store/prefs";
import { getTeam, memberOf, setAvatarPath } from "@/lib/store/team";
import { createServerSupabaseClient } from "@/lib/supabase/server";

// The signed-in person's own settings: their picture and their menu layout. Each action changes
// only the caller's row; nobody can set these for someone else.

const DEMO_NOTE = "Profile pictures are switched off in the demo.";
/** Enough of a file to tell what kind of image it is. */
const HEAD_BYTES = 16;

export type AvatarResult = { ok: true; url: string | null } | { ok: false; error: string };

/**
 * Stores a new profile picture. The browser has already cropped it to a small square, but nothing
 * it says is trusted: size, declared type and the file's own first bytes are checked here, the
 * file name is ours, and the bucket repeats the size and type limits. The file goes up as the
 * person themselves, into their own folder (the storage policy allows no other).
 */
export async function uploadAvatarAction(formData: FormData): Promise<AvatarResult> {
  const me = await currentTeamMember();
  if (!me) return { ok: false, error: "Sign in again to do that." };
  if (isDemoMode()) return { ok: false, error: DEMO_NOTE };

  const file = formData.get("avatar");
  if (!(file instanceof File)) return { ok: false, error: "Choose a photo first." };
  // Size is checked before a single byte is read into memory.
  if (file.size > AVATAR_MAX_BYTES) return { ok: false, error: "That picture is over 2 MB. Choose a smaller one." };
  const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
  const check = checkAvatarUpload({ type: file.type, size: file.size, head });
  if (!check.ok) return { ok: false, error: check.error };

  const path = avatarPath(me.id, Date.now(), check.extension);
  if (!path) return { ok: false, error: "Couldn't save your picture. Try again." };

  const previous = memberOf(await getTeam(), me.email)?.avatarPath ?? null;
  const supabase = await createServerSupabaseClient();
  const bucket = supabase.storage.from(AVATAR_BUCKET);
  const uploaded = await bucket.upload(path, await file.arrayBuffer(), { contentType: check.type, cacheControl: "31536000", upsert: false });
  if (uploaded.error) return { ok: false, error: "Couldn't save your picture. Try again." };

  const saved = await setAvatarPath(me.email, path);
  if (!saved.ok) {
    // Don't leave a file nothing points at. If this cleanup fails too, the file is unreachable
    // from the CRM and only costs its few kilobytes.
    await bucket.remove([path]);
    return { ok: false, error: "Couldn't save your picture. Try again." };
  }
  // The old file is no longer shown anywhere; removing it is tidying, so a failure here changes nothing for the person.
  if (previous && previous !== path) await bucket.remove([previous]);

  revalidatePath("/", "layout");
  return { ok: true, url: avatarUrl(path) };
}

/** Takes the picture away; the person's initial shows again. */
export async function removeAvatarAction(): Promise<AvatarResult> {
  const me = await currentTeamMember();
  if (!me) return { ok: false, error: "Sign in again to do that." };
  if (isDemoMode()) return { ok: false, error: DEMO_NOTE };
  const previous = memberOf(await getTeam(), me.email)?.avatarPath ?? null;
  const saved = await setAvatarPath(me.email, null);
  if (!saved.ok) return { ok: false, error: "Couldn't remove your picture. Try again." };
  if (previous) {
    const supabase = await createServerSupabaseClient();
    await supabase.storage.from(AVATAR_BUCKET).remove([previous]);
  }
  revalidatePath("/", "layout");
  return { ok: true, url: null };
}

export type LayoutResult = { ok: true; where: SavedWhere } | { ok: false; error: string };

/** Switches the signed-in person between the classic menu and the Main / Setup menu. Nobody else's menu changes. */
export async function saveNavLayoutAction(layout: unknown): Promise<LayoutResult> {
  const me = await currentTeamMember();
  if (!me) return { ok: false, error: "Sign in again to do that." };
  if (!isNavLayout(layout)) return { ok: false, error: "That isn't one of the two menus." };
  const where = await saveNavLayout(me.email, layout);
  revalidatePath("/", "layout");
  return { ok: true, where };
}
