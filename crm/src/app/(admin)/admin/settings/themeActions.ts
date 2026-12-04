"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { currentCrmUserEmail } from "@/lib/email/session";
import { setTheme } from "@/lib/store/theme";
import { SCHEME_COOKIE, SCHEME_COOKIE_MAX_AGE, parseTheme } from "@/lib/theme/theme";

/** Saves the signed-in person's own colours. Null puts the default look back. */
export async function saveThemeAction(input: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const email = await currentCrmUserEmail();
  if (!email) return { ok: false, error: "Sign in again to do that." };
  const theme = input === null ? null : parseTheme(input);
  if (input !== null && !theme) return { ok: false, error: "Those colours aren't valid. Pick them again." };
  const { ok } = await setTheme(email, theme);
  if (!ok) return { ok: false, error: "Couldn't save your colours. Try again." };
  // The scheme also goes in a cookie, which is what the first paint of every page reads.
  (await cookies()).set(SCHEME_COOKIE, theme?.scheme === "light" ? "light" : "dark", { path: "/", maxAge: SCHEME_COOKIE_MAX_AGE, sameSite: "lax" });
  revalidatePath("/", "layout");
  return { ok: true };
}
