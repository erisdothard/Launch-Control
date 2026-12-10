import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo/mode";
import { bookingBaseUrl } from "@/lib/booking/server";
import { needsPhoto } from "@/lib/proposals/conceptTheme";
import { parseSiteContent } from "@/lib/proposals/schema";
import { isProposalToken, proposalLinks } from "@/lib/proposals/token";
import { buildState, isSiteSlug, mergeSites, siteLink, type SiteRow, type SiteState } from "./sites";

// Sites, server side. Two readers:
//   app/(admin)/admin/sites   listSites: the table, with the signed-in user's session
//   app/s/[slug]/...          siteSource: where a hand-built site's files are, by slug, with the
//                             service role (no login; the page is meant to be seen by the company)

/** Every built site, newest first. A read failure shows an empty list and is logged. */
export async function listSites(): Promise<SiteRow[]> {
  const base = bookingBaseUrl();
  try {
    const supabase = (await createServerSupabaseClient()) as unknown as SupabaseClient;
    const [hand, built] = await Promise.all([
      supabase.from("sites").select("id, slug, company, lead_id, created_at").order("created_at", { ascending: false }).limit(500),
      supabase
        .from("proposals")
        .select("id, token, status, lead_id, review_score, approved_at, created_at, site_content, leads(business_name)")
        .order("created_at", { ascending: false })
        .limit(500),
    ]);
    if (hand.error) throw hand.error;
    if (built.error) throw built.error;
    const handRows: SiteRow[] = (hand.data ?? []).map((r) => ({
      id: String(r.id),
      kind: "hand",
      company: String(r.company),
      link: base && isSiteSlug(r.slug) ? siteLink(base, r.slug, process.env.SITES_PUBLIC_URL) : null,
      leadId: (r.lead_id as string | null) ?? null,
      state: "ready",
      score: null,
      createdAt: String(r.created_at),
    }));
    const builtRows: SiteRow[] = [];
    for (const r of (built.data ?? []) as Record<string, unknown>[]) {
      const lead = r.leads as { business_name?: string } | { business_name?: string }[] | null;
      const leadName = Array.isArray(lead) ? lead[0]?.business_name : lead?.business_name;
      const progress = buildState(String(r.status));
      const site = progress === "built" && r.site_content ? parseSiteContent(r.site_content) : null;
      if (progress === "built" && !site?.ok) continue;
      const state: SiteState = !site?.ok ? (progress === "failed" ? "failed" : "building") : r.approved_at ? "approved" : needsPhoto(site.value) ? "needs_photos" : "not_approved";
      const name = leadName || (site?.ok ? site.value.brand.name : "");
      if (!name) continue;
      builtRows.push({
        id: String(r.id),
        kind: "generator",
        company: name,
        link: site?.ok && base && isProposalToken(r.token) ? proposalLinks(base, r.token).concept : null,
        leadId: (r.lead_id as string | null) ?? null,
        state,
        score: r.review_score === null || r.review_score === undefined ? null : Number(r.review_score),
        createdAt: String(r.created_at),
      });
    }
    return mergeSites(handRows, builtRows);
  } catch (err) {
    console.error("[sites] list not read", err instanceof Error ? err.message : err);
    return [];
  }
}

const SOURCE_TTL_MS = 60_000;
const sources = new Map<string, { at: number; sourceUrl: string }>();

/**
 * Where a registered hand-built site's files are hosted, or null (unknown slug, demo, no service key).
 * Only found sites are remembered, so a site just added works at once; one just removed can keep
 * answering from a warm server until the entry ages out.
 */
export async function siteSource(slug: unknown): Promise<string | null> {
  if (isDemoMode() || !isSiteSlug(slug)) return null;
  const hit = sources.get(slug);
  if (hit && Date.now() - hit.at < SOURCE_TTL_MS) return hit.sourceUrl;
  const admin = createServiceRoleClient();
  if (!admin) return null;
  const { data, error } = await (admin as unknown as SupabaseClient).from("sites").select("source_url").eq("slug", slug).maybeSingle();
  if (error) {
    console.error("[sites] source not read", slug, error.message);
    return null;
  }
  const sourceUrl = (data?.source_url as string | undefined) ?? null;
  if (!sourceUrl) return null;
  if (sources.size > 500) sources.clear();
  sources.set(slug, { at: Date.now(), sourceUrl });
  return sourceUrl;
}
