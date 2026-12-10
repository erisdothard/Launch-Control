// The written page of a Build proposal (pure). When the worker's page step passes its checks it stores
// one complete HTML document in the proposal-assets bucket, at <proposal id>/site/index-<random>.html,
// and sets proposals.site_html_path. /p/<token> then redirects to /p/<token>/site, which serves that
// document with the protections below; without the column the template renders as before.

export const SITE_PAGE_BUCKET = "proposal-assets";
/** The page step caps a page at 800 KB; this leaves room and still refuses anything unexpected. */
export const SITE_PAGE_MAX_BYTES = 2 * 1024 * 1024;
const SITE_HTML_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/site\/index-[A-Za-z0-9_-]{6,40}\.html$/;

/** True only for a path the worker writes; anything else is never read from storage. */
export function isSiteHtmlPath(path: unknown): path is string {
  return typeof path === "string" && path.length <= 200 && SITE_HTML_PATH.test(path);
}

/**
 * The page runs on the CRM's address, where a signed-in team member's session lives, so it is served
 * sandboxed (its scripts run in an origin of their own), as /s/<slug> pages are. Never indexed, never
 * cached, and the private token never leaves in a Referer.
 */
/**
 * The sandbox keeps the page off the CRM's origin; the rest of the policy keeps it from sending anything
 * anywhere (no fetch, no forms, no foreign images or fonts that could carry the token out). Images and
 * fonts load only from the storage host. The worker checks every page under this same policy
 * (tools/leadgen/leadgen/proposal/page_check.py, page_csp): keep the two in step.
 */
export function sitePageCsp(storageOrigin: string): string {
  const host = new URL(storageOrigin).origin;
  return [
    "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox",
    "default-src 'none'",
    `img-src ${host}`,
    `font-src ${host}`,
    "style-src 'unsafe-inline'",
    "script-src 'unsafe-inline'",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function sitePageHeaders(storageOrigin: string): Record<string, string> {
  return { ...SITE_PAGE_BASE_HEADERS, "content-security-policy": sitePageCsp(storageOrigin) };
}

const SITE_PAGE_BASE_HEADERS: Readonly<Record<string, string>> = {
  "content-type": "text/html; charset=utf-8",
  "x-robots-tag": "noindex, nofollow",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

/** Where /p/<token> sends a visitor when the written page is set. */
export function sitePagePath(token: string): string {
  return `/p/${token}/site`;
}
