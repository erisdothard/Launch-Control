import "server-only";
import { cookies } from "next/headers";
import { withFlag, type OnboardingFlags, type StepKey } from "@/lib/onboarding/steps";
import { UI_COOKIE, UI_COOKIE_MAX_AGE, cookieWithFlags, cookieWithNav, emptyPrefs, mergeUiPrefs, parseUiPrefs, type NavLayout, type UiPrefs } from "@/lib/prefs/uiPrefs";
import { getTeam, memberOf, updateAccountPrefs } from "./team";

// Reading and saving a person's interface choices across their two homes (lib/prefs/uiPrefs.ts):
// the account (crm_users.ui_prefs) and this browser's cookie. Saves go to the account; when the
// account can't be written (the client demo, or before the migration is applied) the choice is
// kept in the browser instead, and the caller is told which happened so the screen can say so.

export type SavedWhere = "account" | "browser";

/** The choices held in this browser's cookie. */
export async function browserPrefs(): Promise<UiPrefs> {
  return parseUiPrefs((await cookies()).get(UI_COOKIE)?.value);
}

/** What applies on this request, given the account's saved choices. */
export async function effectivePrefs(account: UiPrefs): Promise<UiPrefs> {
  return mergeUiPrefs(account, await browserPrefs());
}

/** The signed-in person's choices as they apply right now. No email, or no saved copy, means the defaults. */
export async function getMyPrefs(email: string | null | undefined): Promise<UiPrefs> {
  const me = memberOf(await getTeam(), email);
  return effectivePrefs(me?.prefs ?? emptyPrefs());
}

// Only callable where cookies can be written: server actions and route handlers.
async function writeCookie(value: string | null): Promise<void> {
  const jar = await cookies();
  if (value === null) jar.delete(UI_COOKIE);
  else jar.set(UI_COOKIE, value, { path: "/", maxAge: UI_COOKIE_MAX_AGE, sameSite: "lax", httpOnly: true, secure: process.env.NODE_ENV === "production" });
}

/** Saves the menu layout. Once the account holds it, the browser's own choice is dropped so the two can't disagree. */
export async function saveNavLayout(email: string, nav: NavLayout): Promise<SavedWhere> {
  const { ok } = await updateAccountPrefs(email, (p) => ({ ...p, nav }));
  const current = (await cookies()).get(UI_COOKIE)?.value;
  await writeCookie(cookieWithNav(current, ok ? null : nav));
  return ok ? "account" : "browser";
}

/** Sets or clears one checklist flag ("skipped" or "reviewed") for one step. */
export async function saveOnboardingFlag(email: string, kind: keyof OnboardingFlags, step: StepKey, on: boolean): Promise<SavedWhere> {
  const { ok } = await updateAccountPrefs(email, (p) => ({ ...p, onboarding: withFlag(p.onboarding, kind, step, on) }));
  const current = (await cookies()).get(UI_COOKIE)?.value;
  // The browser holds the flag only while the account can't; flags from both places add up when read.
  const browserFlags = withFlag(parseUiPrefs(current).onboarding, kind, step, ok ? false : on);
  await writeCookie(cookieWithFlags(current, browserFlags));
  return ok ? "account" : "browser";
}
