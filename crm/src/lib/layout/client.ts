// Browser side of the layout cookie: read what is saved, apply one change, write it back.
import { LAYOUT_COOKIE, LAYOUT_COOKIE_MAX_AGE, mergeLayout, parseLayout, serialiseLayout, type LayoutPatch, type LayoutPrefs } from "./prefs";

function readCookie(): string | undefined {
  if (typeof document === "undefined") return undefined;
  const prefix = `${LAYOUT_COOKIE}=`;
  return document.cookie
    .split("; ")
    .find((part) => part.startsWith(prefix))
    ?.slice(prefix.length);
}

/**
 * CROSS-DEVICE SYNC PLUGS IN HERE.
 * Every saved layout change passes through this one function. Today it only writes the cookie,
 * which keeps the layout on this browser. To follow a person across devices, also send `prefs`
 * to the server from here (for example a server action writing crm_users.ui_prefs) and seed the
 * cookie from that column in src/lib/layout/server.ts. Nothing else needs to change.
 */
function persistLayout(prefs: LayoutPrefs): void {
  document.cookie = `${LAYOUT_COOKIE}=${serialiseLayout(prefs)}; path=/; max-age=${LAYOUT_COOKIE_MAX_AGE}; samesite=lax`;
}

/** Applies one change on top of whatever this browser has saved (other screens' settings are kept). */
export function saveLayout(patch: LayoutPatch): void {
  if (typeof document === "undefined") return;
  persistLayout(mergeLayout(parseLayout(readCookie()), patch));
}
