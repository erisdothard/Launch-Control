"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { currentCrmUserEmail } from "@/lib/email/session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo/mode";
import { logActivity } from "@/lib/store/activity";
import { newProposalToken } from "@/lib/proposals/token";
import { PROPOSAL_SECTION_IDS, parseProposalContent, parseSiteContent } from "@/lib/proposals/schema";
import { PANEL_COPY } from "@/lib/proposals/copy";
import { needsPhoto } from "@/lib/proposals/conceptTheme";

// The lead page's Build proposal panel. Queueing inserts a proposals row the worker picks up
// (tools/leadgen/leadgen/proposal/run.py); edits and approval write the same row. Nothing here sends
// anything: Max copies the link into his own email after approving.

type Result = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const URL_MAX = 500;
const LINKS_MAX = 12;
const BRIEF_MAX = 20000;

/** An http(s) address, with https:// added to a bare domain; null when it isn't one. */
function cleanUrl(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  const withScheme = /^https?:\/\//i.test(v) ? v : `https://${v}`;
  if (withScheme.length > URL_MAX || !URL.canParse(withScheme)) return null;
  const u = new URL(withScheme);
  return u.hostname.includes(".") ? u.toString() : null;
}

async function db(): Promise<SupabaseClient> {
  return (await createServerSupabaseClient()) as unknown as SupabaseClient;
}

export interface ProposalInput {
  url: string;
  links: string;
  brief: string;
}

export async function queueProposalAction(leadId: string, input: ProposalInput): Promise<Result> {
  const email = await currentCrmUserEmail();
  if (!email) return { ok: false, error: "Sign in again to build a proposal." };
  if (isDemoMode()) return { ok: false, error: "The demo doesn't build proposals." };
  if (typeof leadId !== "string" || !UUID.test(leadId)) return { ok: false, error: "That lead doesn't exist." };

  const rawUrl = typeof input?.url === "string" ? input.url : "";
  const url = cleanUrl(rawUrl);
  if (rawUrl.trim() && !url) return { ok: false, error: "That website address doesn't look right." };
  const lines = (typeof input?.links === "string" ? input.links : "").split(/\s*\n\s*|\s+/).filter(Boolean);
  if (lines.length > LINKS_MAX) return { ok: false, error: `Keep it to ${LINKS_MAX} links.` };
  const links: string[] = [];
  for (const line of lines) {
    const link = cleanUrl(line);
    if (!link) return { ok: false, error: `“${line.slice(0, 60)}” isn't a link.` };
    links.push(link);
  }
  const brief = (typeof input?.brief === "string" ? input.brief : "").replace(/\r\n?/g, "\n").trim();
  if (brief.length > BRIEF_MAX) return { ok: false, error: "The brief is too long. Keep the facts that matter." };
  if (!url && links.length === 0 && !brief) return { ok: false, error: PANEL_COPY.needInput };

  const supabase = await db();
  const { data: lead, error: leadError } = await supabase.from("leads").select("id, business_name").eq("id", leadId).maybeSingle();
  if (leadError || !lead) return { ok: false, error: "That lead doesn't exist any more." };
  const { error } = await supabase.from("proposals").insert({
    lead_id: leadId,
    input_url: url,
    input_links: links,
    input_brief: brief || null,
    token: newProposalToken(),
    requested_by: email,
  });
  if (error) {
    console.error("[proposal] not queued", leadId, error.message);
    return { ok: false, error: "Couldn't queue it. Try again in a moment." };
  }
  await logActivity({ entityType: "lead", entityId: leadId, entityLabel: (lead as { business_name: string }).business_name, action: "updated", detail: "proposal build queued" });
  revalidatePath(`/admin/leads/${leadId}`);
  return { ok: true };
}

export interface ProposalEdits {
  headline: string;
  intro: string;
  sections: { id: string; title: string; body: string; points: string }[];
  heroTitle: string;
  heroBody: string;
}

const linesOf = (v: string) => v.split("\n").map((l) => l.trim()).filter(Boolean);

export async function saveProposalTextAction(proposalId: string, edits: ProposalEdits): Promise<Result> {
  const email = await currentCrmUserEmail();
  if (!email) return { ok: false, error: "Sign in again to save." };
  if (typeof proposalId !== "string" || !UUID.test(proposalId)) return { ok: false, error: "That proposal doesn't exist." };
  const supabase = await db();
  const { data, error } = await supabase.from("proposals").select("lead_id, site_content, proposal_content").eq("id", proposalId).maybeSingle();
  if (error || !data) return { ok: false, error: "That proposal doesn't exist any more." };
  const row = data as { lead_id: string; site_content: unknown; proposal_content: unknown };
  const site = parseSiteContent(row.site_content);
  const current = parseProposalContent(row.proposal_content);
  if (!site.ok || !current.ok) return { ok: false, error: "This proposal isn't built yet." };

  const sections = PROPOSAL_SECTION_IDS.map((id) => {
    const was = current.value.sections.find((s) => s.id === id)!;
    const edit = edits?.sections?.find((s) => s?.id === id);
    return edit ? { id, title: String(edit.title ?? ""), body: String(edit.body ?? ""), points: linesOf(String(edit.points ?? "")) } : was;
  });
  const proposal = parseProposalContent({ ...current.value, headline: String(edits?.headline ?? ""), intro: String(edits?.intro ?? ""), sections });
  if (!proposal.ok) return { ok: false, error: `Check the text: ${proposal.error}` };
  const nextSite = parseSiteContent({ ...site.value, hero: { ...site.value.hero, title: String(edits?.heroTitle ?? ""), body: String(edits?.heroBody ?? "") } });
  if (!nextSite.ok) return { ok: false, error: `Check the concept text: ${nextSite.error}` };

  const now = new Date().toISOString();
  const { error: writeError } = await supabase
    .from("proposals")
    .update({ proposal_content: proposal.value, site_content: nextSite.value, edited_at: now, updated_at: now })
    .eq("id", proposalId);
  if (writeError) return { ok: false, error: "Couldn't save. Try again in a moment." };
  revalidatePath(`/admin/leads/${row.lead_id}`);
  return { ok: true };
}

export async function approveProposalAction(proposalId: string): Promise<Result> {
  const email = await currentCrmUserEmail();
  if (!email) return { ok: false, error: "Sign in again to approve." };
  if (typeof proposalId !== "string" || !UUID.test(proposalId)) return { ok: false, error: "That proposal doesn't exist." };
  const supabase = await db();
  // The photo rule: a concept with no real photo on its first screen is not sent.
  // It fails closed: a row that can't be read or parsed is not approved either.
  const { data: row, error: readError } = await supabase.from("proposals").select("site_content").eq("id", proposalId).maybeSingle();
  if (readError) return { ok: false, error: "Could not read that proposal. Try again." };
  if (!row) return { ok: false, error: "That proposal doesn't exist." };
  const site = parseSiteContent((row as { site_content: unknown }).site_content);
  if (!site.ok || needsPhoto(site.value)) return { ok: false, error: PANEL_COPY.needsPhotoError };
  const { data, error } = await supabase
    .from("proposals")
    .update({ approved_at: new Date().toISOString(), approved_by: email, updated_at: new Date().toISOString() })
    .eq("id", proposalId)
    .eq("status", "ready")
    .select("lead_id")
    .maybeSingle();
  if (error || !data) return { ok: false, error: "Only a finished proposal can be approved." };
  const leadId = (data as { lead_id: string }).lead_id;
  const { data: lead } = await supabase.from("leads").select("business_name").eq("id", leadId).maybeSingle();
  await logActivity({ entityType: "lead", entityId: leadId, entityLabel: (lead as { business_name: string } | null)?.business_name ?? "", action: "updated", detail: "proposal approved" });
  revalidatePath(`/admin/leads/${leadId}`);
  return { ok: true };
}
