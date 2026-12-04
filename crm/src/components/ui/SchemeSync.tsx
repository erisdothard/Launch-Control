"use client";

import { useEffect } from "react";
import { SCHEME_COOKIE, SCHEME_COOKIE_MAX_AGE, type Scheme } from "@/lib/theme/theme";

// <html data-scheme> is drawn from a cookie so the first paint is right. The saved choice lives
// with the person's colours, so on a browser that has never seen it (a new device) the cookie is
// missing or stale: this brings the page and the cookie into line with what was saved. Renders nothing.
export default function SchemeSync({ scheme }: { scheme: Scheme }) {
  useEffect(() => {
    const root = document.documentElement;
    if ((root.dataset.scheme ?? "dark") === scheme) return;
    root.dataset.scheme = scheme;
    document.cookie = `${SCHEME_COOKIE}=${scheme}; path=/; max-age=${SCHEME_COOKIE_MAX_AGE}; samesite=lax`;
  }, [scheme]);
  return null;
}
