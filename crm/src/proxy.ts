import { updateSession } from "@/lib/supabase/middleware";
import { NextResponse, type NextRequest } from "next/server";
import { NAV_PREVIEW_PARAM, UI_COOKIE, UI_COOKIE_MAX_AGE, cookieWithNav, navPreviewFromParam } from "@/lib/prefs/uiPrefs";

// `?nav=setup` on any CRM page tries the Main / Setup menu in this browser only; `?nav=classic`
// ends the preview. It writes the browser cookie and reloads the same page without the parameter,
// so the layout that renders next already sees the choice. No account is touched, and the reload
// goes through the sign-in check below like any other request.
function navPreview(request: NextRequest): NextResponse | null {
  const choice = navPreviewFromParam(request.nextUrl.searchParams.get(NAV_PREVIEW_PARAM));
  if (!choice || !request.nextUrl.pathname.startsWith("/admin")) return null;
  const url = request.nextUrl.clone();
  url.searchParams.delete(NAV_PREVIEW_PARAM);
  const response = NextResponse.redirect(url);
  const value = cookieWithNav(request.cookies.get(UI_COOKIE)?.value, choice === "setup" ? "setup" : null);
  if (value === null) response.cookies.delete(UI_COOKIE);
  else response.cookies.set(UI_COOKIE, value, { path: "/", maxAge: UI_COOKIE_MAX_AGE, sameSite: "lax", httpOnly: true, secure: request.nextUrl.protocol === "https:" });
  return response;
}

export async function proxy(request: NextRequest) {
  return navPreview(request) ?? (await updateSession(request));
}

export const config = {
  matcher: ["/admin/:path*", "/login"],
};
