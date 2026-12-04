// Each person's interface choices (crm_users.ui_prefs, migration 20261205000020_ui_prefs.sql): which
// menu layout they use and what they've set aside on the setup checklist. Pure helpers: safe on the
// server, in the proxy and in client components.
//
// Two copies can exist. The account copy is the saved one and follows the person between devices.
// The browser copy is a cookie: `?nav=setup` on any CRM page writes it so someone can try the new
// menu in their own session, and it is where a choice lands when the account copy can't be saved
// (the client demo has no way to write accounts). Nobody's menu changes unless one of the two says so.

import { isStepKey, type OnboardingFlags, type StepKey } from "@/lib/onboarding/steps";

export type NavLayout = "classic" | "setup";

export interface UiPrefs {
  /** Null: no choice made, which means the classic menu. */
  nav: NavLayout | null;
  onboarding: OnboardingFlags;
}

export const UI_COOKIE = "lc-ui";
export const UI_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;
/** The query parameter that previews a layout: `?nav=setup` to try it, `?nav=classic` to go back. */
export const NAV_PREVIEW_PARAM = "nav";

export function emptyPrefs(): UiPrefs {
  return { nav: null, onboarding: { skipped: [], reviewed: [] } };
}

export function isNavLayout(v: unknown): v is NavLayout {
  return v === "classic" || v === "setup";
}

function stepList(v: unknown): StepKey[] {
  const out: StepKey[] = [];
  if (Array.isArray(v)) for (const k of v) if (isStepKey(k) && !out.includes(k)) out.push(k);
  return out;
}

/** A saved value (a jsonb object, a cookie string, or anything else) as valid prefs. Never throws. */
export function parseUiPrefs(value: unknown): UiPrefs {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return emptyPrefs();
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyPrefs();
  const o = raw as Record<string, unknown>;
  const ob = o.onboarding && typeof o.onboarding === "object" ? (o.onboarding as Record<string, unknown>) : {};
  return { nav: isNavLayout(o.nav) ? o.nav : null, onboarding: { skipped: stepList(ob.skipped), reviewed: stepList(ob.reviewed) } };
}

/** What to store: only what was chosen, or null when nothing was. */
export function serializeUiPrefs(prefs: UiPrefs): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  if (prefs.nav) out.nav = prefs.nav;
  const { skipped, reviewed } = prefs.onboarding;
  if (skipped.length || reviewed.length) out.onboarding = { ...(skipped.length ? { skipped } : {}), ...(reviewed.length ? { reviewed } : {}) };
  return Object.keys(out).length ? out : null;
}

/** What applies on this request: the browser's layout choice wins, checklist flags add up. */
export function mergeUiPrefs(account: UiPrefs, browser: UiPrefs): UiPrefs {
  const union = (a: StepKey[], b: StepKey[]) => [...a, ...b.filter((k) => !a.includes(k))];
  return {
    nav: browser.nav ?? account.nav,
    onboarding: {
      skipped: union(account.onboarding.skipped, browser.onboarding.skipped),
      reviewed: union(account.onboarding.reviewed, browser.onboarding.reviewed),
    },
  };
}

export function navLayoutOf(prefs: UiPrefs): NavLayout {
  return prefs.nav === "setup" ? "setup" : "classic";
}

/** `?nav=` as a layout, or null when the parameter is missing or not one we know. */
export function navPreviewFromParam(value: string | null | undefined): NavLayout | null {
  return isNavLayout(value) ? value : null;
}

/**
 * The browser cookie after a layout choice. `nav: null` drops the browser's choice so the account's
 * applies again. Returns null when nothing is left to keep, meaning the cookie should be deleted.
 */
export function cookieWithNav(current: string | undefined, nav: NavLayout | null): string | null {
  const next = serializeUiPrefs({ ...parseUiPrefs(current), nav });
  return next ? JSON.stringify(next) : null;
}

export function cookieWithFlags(current: string | undefined, flags: OnboardingFlags): string | null {
  const next = serializeUiPrefs({ ...parseUiPrefs(current), onboarding: flags });
  return next ? JSON.stringify(next) : null;
}
