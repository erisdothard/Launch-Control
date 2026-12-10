// Sites: the rules for a hand-built site served through this CRM at /s/<slug>. Pure functions,
// tested in sites.test.mjs. The route (app/s/[slug]/[[...path]]/route.ts) fetches the site's files
// from where they are hosted and hands them on, so the company sees a Launch Control address.

/** The only places a hand-built site's files may be fetched from. */
export const SITE_HOSTS: readonly string[] = ["preview.syntraai.tech"];

export const SITE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SLUG_MAX = 80;
const PATH_PART = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PATH_PARTS_MAX = 6;
const COMPANY_MAX = 200;

export function isSiteSlug(slug: unknown): slug is string {
  return typeof slug === "string" && slug.length <= SLUG_MAX && SITE_SLUG.test(slug);
}

/** A site's hosted address as given by a person: https, an allowed host, one folder. Null when it isn't. */
export function cleanSourceUrl(value: unknown): { sourceUrl: string; slug: string } | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  if (!v || withScheme.length > 500 || !URL.canParse(withScheme)) return null;
  const u = new URL(withScheme);
  if (u.protocol !== "https:" || !SITE_HOSTS.includes(u.hostname) || u.port || u.username || u.password) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length !== 1 || !isSiteSlug(parts[0])) return null;
  return { sourceUrl: `https://${u.hostname}/${parts[0]}/`, slug: parts[0] };
}

export function cleanCompany(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.replace(/\s+/g, " ").trim();
  return v && v.length <= COMPANY_MAX ? v : null;
}

/**
 * The address to fetch for one request under /s/<slug>, or null when anything about it is off.
 * The stored address is checked again on every request: only an allowed host, only this site's folder.
 */
export function upstreamUrl(sourceUrl: string, path: readonly string[]): string | null {
  const source = cleanSourceUrl(sourceUrl);
  if (!source || path.length > PATH_PARTS_MAX) return null;
  for (const part of path) if (!PATH_PART.test(part) || part.includes("..")) return null;
  return source.sourceUrl + path.join("/");
}

/**
 * The public link for a hand-built site: under the CRM's public base URL at /s/<slug>, or, when the
 * short sites address is set up (SITES_PUBLIC_URL), straight under that.
 */
export function siteLink(base: string, slug: string, sitesBase?: string | null): string {
  if (!isSiteSlug(slug)) throw new Error("Not a site slug");
  const short = sitesBase?.trim().replace(/\/+$/, "");
  return short ? `${short}/${slug}` : `${base.replace(/\/+$/, "")}/s/${slug}`;
}

/** With a base set, an in-page link (#section) would leave the page; this keeps it a scroll. The page's own markup is untouched. */
const STAY_ON_PAGE =
  '<script>document.addEventListener("click",function(e){var a=e.target&&e.target.closest?e.target.closest("a[href^=\\"#\\"]"):null;if(!a||e.defaultPrevented)return;var id=decodeURIComponent(a.getAttribute("href").slice(1));var to=id?document.getElementById(id):document.documentElement;if(!to)return;e.preventDefault();to.scrollIntoView();});</script>';

/**
 * The page as served at /s/<slug> (no trailing slash): a base makes its own files resolve under
 * /s/<slug>/, and a small script keeps its in-page links on the page.
 */
export function rehomeHtml(html: string, slug: string): string {
  if (!isSiteSlug(slug)) throw new Error("Not a site slug");
  if (/<base\s[^>]*href=/i.test(html)) return html;
  return html.replace(/<head(\s[^>]*)?>/i, (head) => `${head}<base href="/s/${slug}/">${STAY_ON_PAGE}`);
}

export type SiteKind = "hand" | "generator";
export type SiteState = "ready" | "approved" | "not_approved" | "needs_photos" | "building" | "failed";

/** A generator build's row status as the list shows it, before its content is looked at. */
export function buildState(status: string): "building" | "failed" | "built" {
  if (status === "ready") return "built";
  return status === "failed" ? "failed" : "building";
}

export interface SiteRow {
  id: string;
  kind: SiteKind;
  company: string;
  link: string | null;
  leadId: string | null;
  state: SiteState;
  score: number | null;
  createdAt: string;
}

function newestFirst(a: SiteRow, b: SiteRow): number {
  return Date.parse(b.createdAt) - Date.parse(a.createdAt);
}

export function canSend(state: SiteState): boolean {
  return state === "ready" || state === "approved";
}

/** Sites that can be sent first, then newest first; only the newest generator build per lead. */
export function mergeSites(hand: readonly SiteRow[], generated: readonly SiteRow[]): SiteRow[] {
  const seen = new Set<string>();
  const newestPerLead = [...generated]
    .sort(newestFirst)
    .filter((r) => {
      const key = r.leadId ?? r.id;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  return [...hand, ...newestPerLead].sort((a, b) => Number(canSend(b.state)) - Number(canSend(a.state)) || newestFirst(a, b));
}
