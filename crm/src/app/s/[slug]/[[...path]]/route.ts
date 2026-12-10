import { siteSource } from "@/lib/sites/server";
import { rehomeHtml, upstreamUrl } from "@/lib/sites/sites";

// A hand-built site, served at /s/<slug> so the link a company gets is a Launch Control address.
// Only sites registered in the sites table are served, and only from the allowed hosts
// (lib/sites/sites.ts). Read-only: GET, no cookies either way, nothing of the visitor's is passed on.
//
// The page runs on this CRM's address, where a signed-in team member's session lives, so it is
// served sandboxed: its scripts run in an origin of their own and can't read this site's cookies or
// act as whoever opened the link. Its files answer any origin, because a sandboxed page asks for
// its own fonts as a stranger.

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BYTES = 12 * 1024 * 1024;
const PASS_HEADERS = ["content-type", "etag", "last-modified"];
const PAGE_SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox";
/** What a static site is made of. Anything else (SVG and XML can carry script) is not handed on. */
const FILE_TYPES = ["text/html", "text/css", "text/javascript", "application/javascript", "application/json", "image/png", "image/jpeg", "image/webp", "image/avif", "image/gif", "image/x-icon", "image/vnd.microsoft.icon", "font/woff2", "font/woff", "video/mp4", "text/plain"];

/** The whole body, or null once it passes the cap (a missing or wrong content-length can't get around it). */
async function readCapped(body: ReadableStream<Uint8Array> | null): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.byteLength;
  }
  return out;
}

function notFound(): Response {
  return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string; path?: string[] }> }): Promise<Response> {
  const { slug, path = [] } = await params;
  const source = await siteSource(slug);
  const target = source ? upstreamUrl(source, path) : null;
  if (!target) return notFound();

  let upstream: Response;
  try {
    upstream = await fetch(target, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (err) {
    console.error("[sites] fetch failed", slug, err instanceof Error ? err.message : err);
    return new Response("This page could not be loaded. Try again shortly.", { status: 502, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  if (!upstream.ok) return notFound();
  const type = (upstream.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  if (!FILE_TYPES.includes(type)) return notFound();
  let bytes: Uint8Array<ArrayBuffer> | null;
  try {
    bytes = await readCapped(upstream.body);
  } catch (err) {
    console.error("[sites] read failed", slug, err instanceof Error ? err.message : err);
    bytes = null;
  }
  if (!bytes) return notFound();

  const headers = new Headers({ "x-robots-tag": "noindex, nofollow", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" });
  for (const name of PASS_HEADERS) {
    const value = upstream.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (type === "text/html") {
    headers.delete("etag");
    headers.set("cache-control", "no-store");
    headers.set("content-security-policy", PAGE_SANDBOX);
    return new Response(rehomeHtml(new TextDecoder().decode(bytes), slug), { status: 200, headers });
  }
  headers.set("cache-control", "public, max-age=3600, s-maxage=3600");
  headers.set("access-control-allow-origin", "*");
  headers.set("content-security-policy", "sandbox");
  return new Response(bytes, { status: 200, headers });
}
