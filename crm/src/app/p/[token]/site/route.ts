import { siteHtmlForPath, siteHtmlPathForToken } from "@/lib/proposals/server";
import { sitePageHeaders } from "@/lib/proposals/sitePage";

// /p/<token>/site: the proposal's written page (one HTML document the worker wrote and checked), read
// from storage and served sandboxed (lib/proposals/sitePage.ts). /p/<token> redirects here when the
// page is set. A page can't share its segment with a route handler, so the HTML lives one level down.
// GET only, no cookies read or set. No page for the token: 404 (the template stays at /p/<token>).

function notFound(): Response {
  return new Response("Not found", {
    status: 404,
    headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" },
  });
}

export async function GET(_request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const { token } = await params;
  const storage = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!storage || !URL.canParse(storage)) return notFound();
  const path = await siteHtmlPathForToken(token);
  if (!path) return notFound();
  const html = await siteHtmlForPath(path);
  if (html === null) return notFound();
  return new Response(html, { status: 200, headers: new Headers(sitePageHeaders(storage)) });
}
