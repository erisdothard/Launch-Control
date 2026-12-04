import "server-only";
import { cookies } from "next/headers";
import { LAYOUT_COOKIE, parseLayout, type LayoutPrefs } from "./prefs";

/** This person's saved layout, read on the server so the first paint is already the right shape. */
export async function getLayoutPrefs(): Promise<LayoutPrefs> {
  return parseLayout((await cookies()).get(LAYOUT_COOKIE)?.value);
}
