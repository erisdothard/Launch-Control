import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo/mode";
import { bookingBaseUrl } from "@/lib/booking/server";
import { parseCapturedView, parsePlaybook, parseProposalContent, parseSiteContent, type CapturedView, type Playbook, type ProposalContent, type SiteContent } from "./schema";
import { isProposalToken, proposalLinks } from "./token";
import { isSiteHtmlPath, SITE_PAGE_BUCKET, SITE_PAGE_MAX_BYTES } from "./sitePage";

// Build proposal, server side. Two readers:
//   app/p/[token]/...           loadPublicProposal: the public pages, by token, with the service role
//                               (no login; the token is the credential). The demo has no service key: 404.
//   app/(admin)/.../leads/[id]  getLeadProposal: the lead page panel, with the signed-in user's session.

export const PROPOSAL_STATUSES = ["queued", "capturing", "building", "reviewing", "ready", "failed"] as const;
export type ProposalStatus = (typeof PROPOSAL_STATUSES)[number];

export interface PublicProposal {
  id: string;
  site: SiteContent;
  proposal: ProposalContent | null;
  view: CapturedView;
  /** Who on our team built it, for the proposal's reply button; only a Launch Control address. */
  replyTo: string | null;
}

const TEAM_EMAIL = /^[a-z0-9._%+-]+@golaunchcontrol\.com$/i;

/** The pages' content for a token, or null (unknown token, not built yet, content invalid, demo). */
export async function loadPublicProposal(token: unknown): Promise<PublicProposal | null> {
  if (isDemoMode() || !isProposalToken(token)) return null;
  try {
    const row = (await previewRow(token)) ?? (await storedRow(token));
    if (!row?.site_content) return null;
    const site = parseSiteContent(row.site_content);
    if (!site.ok) {
      console.error("[proposal] site content invalid", row.id, site.error);
      return null;
    }
    const proposal = row.proposal_content ? parseProposalContent(row.proposal_content) : null;
    if (proposal && !proposal.ok) console.error("[proposal] proposal content invalid", row.id, proposal.error);
    const replyTo = row.requested_by && TEAM_EMAIL.test(row.requested_by) ? row.requested_by : null;
    return { id: row.id, site: site.value, proposal: proposal?.ok ? proposal.value : null, view: parseCapturedView(row.captured), replyTo };
  } catch (err) {
    console.error("[proposal] not loaded", err instanceof Error ? err.message : err);
    return null;
  }
}

type ProposalRow = { id: string; site_content: unknown; proposal_content: unknown; captured: unknown; requested_by: string | null };

async function storedRow(token: string): Promise<ProposalRow | null> {
  const admin = createServiceRoleClient();
  if (!admin) return null;
  const { data, error } = await (admin as unknown as SupabaseClient)
    .from("proposals")
    .select("id, site_content, proposal_content, captured, requested_by")
    .eq("token", token)
    .maybeSingle();
  if (error) throw error;
  return data as ProposalRow | null;
}

/**
 * Local design work only: with PROPOSAL_PREVIEW_DIR set on a dev server, /p/<token> reads
 * <dir>/<token>.json (a saved row) instead of the database. Never runs in a production build.
 */
async function previewRow(token: string): Promise<ProposalRow | null> {
  const dir = process.env.PROPOSAL_PREVIEW_DIR;
  if (process.env.NODE_ENV !== "development" || !dir) return null;
  const { readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  try {
    const saved = JSON.parse(await readFile(join(dir, `${token}.json`), "utf8")) as Partial<ProposalRow>;
    return { id: `preview-${token.slice(0, 8)}`, site_content: saved.site_content, proposal_content: saved.proposal_content ?? null, captured: saved.captured ?? null, requested_by: saved.requested_by ?? null };
  } catch (err) {
    console.warn("[proposal] preview file not used", token.slice(0, 8), err instanceof Error ? err.message : err);
    return null;
  }
}

export interface LeadProposal {
  id: string;
  status: ProposalStatus;
  stage: string | null;
  inputUrl: string;
  inputLinks: string[];
  inputBrief: string;
  reviewScore: number | null;
  reviewNotes: string;
  rounds: number;
  error: string | null;
  approvedAt: string | null;
  createdAt: string;
  site: SiteContent | null;
  proposal: ProposalContent | null;
  links: { concept: string; proposal: string } | null;
  /** What each playbook step did on this build; null on builds made before the steps existed. */
  playbook: Playbook;
}

/** The lead's newest proposal, or null. A read failure (say, the migration not applied) hides the panel's history only. */
export async function getLeadProposal(leadId: string): Promise<LeadProposal | null> {
  try {
    const supabase = (await createServerSupabaseClient()) as unknown as SupabaseClient;
    const { data, error } = await supabase
      .from("proposals")
      .select("id, status, stage, token, input_url, input_links, input_brief, review_score, review_notes, rounds, error, approved_at, created_at, site_content, proposal_content, captured")
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const r = data as Record<string, unknown>;
    const site = r.site_content ? parseSiteContent(r.site_content) : null;
    const proposal = r.proposal_content ? parseProposalContent(r.proposal_content) : null;
    const base = bookingBaseUrl();
    return {
      id: String(r.id),
      status: r.status as ProposalStatus,
      stage: (r.stage as string | null) ?? null,
      inputUrl: (r.input_url as string | null) ?? "",
      inputLinks: (r.input_links as string[] | null) ?? [],
      inputBrief: (r.input_brief as string | null) ?? "",
      reviewScore: r.review_score === null || r.review_score === undefined ? null : Number(r.review_score),
      reviewNotes: (r.review_notes as string | null) ?? "",
      rounds: Number(r.rounds ?? 0),
      error: (r.error as string | null) ?? null,
      approvedAt: (r.approved_at as string | null) ?? null,
      createdAt: String(r.created_at),
      site: site?.ok ? site.value : null,
      proposal: proposal?.ok ? proposal.value : null,
      links: base && site?.ok ? proposalLinks(base, String(r.token)) : null,
      playbook: parsePlaybook(r.captured),
    };
  } catch (err) {
    console.error("[proposal] lead proposal not read", leadId, err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * The stored path of the proposal's written page (lib/proposals/sitePage.ts), or null: unknown token,
 * no page, demo, or any read error (say, the site_html_path migration not applied yet), so the
 * template keeps rendering whenever the page can't be found.
 */
export async function siteHtmlPathForToken(token: unknown): Promise<string | null> {
  if (isDemoMode() || !isProposalToken(token)) return null;
  const admin = createServiceRoleClient();
  if (!admin) return null;
  try {
    const { data, error } = await (admin as unknown as SupabaseClient)
      .from("proposals")
      .select("site_html_path")
      .eq("token", token)
      .maybeSingle();
    if (error) throw error;
    const path = (data as { site_html_path?: unknown } | null)?.site_html_path;
    return isSiteHtmlPath(path) ? path : null;
  } catch (err) {
    console.error("[proposal] site page path not read", err instanceof Error ? err.message : err);
    return null;
  }
}

/** The written page's HTML, or null when it is missing, unreadable or over the size cap. */
export async function siteHtmlForPath(path: string): Promise<string | null> {
  if (!isSiteHtmlPath(path)) return null;
  const admin = createServiceRoleClient();
  if (!admin) return null;
  try {
    const { data, error } = await admin.storage.from(SITE_PAGE_BUCKET).download(path);
    if (error || !data) throw error ?? new Error("no data");
    if (data.size > SITE_PAGE_MAX_BYTES) {
      console.error("[proposal] site page over the cap", path, data.size);
      return null;
    }
    return new TextDecoder().decode(await data.arrayBuffer());
  } catch (err) {
    console.error("[proposal] site page not read", path, err instanceof Error ? err.message : err);
    return null;
  }
}
