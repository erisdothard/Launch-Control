// The Lead Gen page's picture of the whole process (Max's Next list, section 1):
// Researching → Qualifying → Finding contacts → Verifying → Drafting → Awaiting approval → Scheduled → Sent,
// with counts from real rows, the latest search's brief and what the AI understood of it, found vs
// rejected and why, the leads people rejected (what the qualifier learns from), and segments with a
// fit score and results.
//
// Reads lead_gen_runs.brief/criteria, lead_gen_candidates and leads.fit_* / reject_reason, which the
// generated Database type doesn't know yet (migration 20261204000003), so these queries go through an
// untyped view of the same signed-in client. In the client demo the same client points at the demo
// schema, which has copies of every table read here except agent_runs (that read is optional).
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStoreClient, type StoreClient } from "./db";
import { AUTOMATED_LEAD_SOURCE } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Untyped = SupabaseClient<any, any, any>;

export const PIPELINE_STAGES = [
  "researching",
  "qualifying",
  "finding_contacts",
  "verifying",
  "drafting",
  "awaiting_approval",
  "scheduled",
  "sent",
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export interface ProposedSegment {
  name: string;
  why: string;
  fitScore: number;
}

/** What the worker understood of a brief (tools/leadgen/leadgen/brief.py Criteria). */
export interface BriefCriteria {
  interpreted: boolean;
  summary: string;
  reasoning: string;
  targetCount: number | null;
  states: string[];
  searchKeywords: string[];
  size: string;
  mustHave: string[];
  exclude: string[];
  decisionMakerTitles: string[];
  proposedSegments: ProposedSegment[];
  error: string | null;
}

export interface CandidateRejection {
  id: string;
  businessName: string;
  place: string;
  reason: string;
  stage: string;
  createdAt: string;
}

export interface HumanRejection {
  id: string;
  businessName: string;
  segment: string | null;
  reason: string | null;
  at: string | null;
}

export interface SegmentResult {
  name: string;
  /** The AI's fit score for the segment (from the brief), else the average fit of its leads. */
  fitScore: number | null;
  fitFromBrief: boolean;
  leads: number;
  contacted: number;
  replies: number;
  rejectedByTeam: number;
  status: "working" | "testing" | "ready" | "proposed" | "needs_look";
}

export interface LatestSearch {
  id: string;
  status: string;
  stage: string | null;
  brief: string | null;
  criteria: BriefCriteria | null;
  found: number;
  checked: number;
  kept: number;
  rejected: number;
  topReasons: { reason: string; count: number }[];
  startedAt: string;
}

export interface WriterStatus {
  status: string;
  decision: string;
  at: string;
}

export interface LeadGenPipeline {
  counts: Record<PipelineStage, number>;
  /** Stages with work happening right now (a run on, a rewrite pending). */
  active: PipelineStage[];
  latest: LatestSearch | null;
  /** The newest brief anyone wrote, to start the next one from. */
  lastBrief: string | null;
  rejections: CandidateRejection[];
  humanRejections: HumanRejection[];
  segments: SegmentResult[];
  writer: WriterStatus | null;
  /** New leads with an email that score too low for the writer to draft. */
  heldBack: number;
}

const REPLIED = new Set(["replied", "meeting", "proposal", "negotiation", "converted"]);
const USABLE_MIN_SCORE = 55; // tools/leadgen/leadgen/metrics.py
const RESEARCH_STAGES = new Set(["starting", "reading the brief", "searching", "reading websites"]);
const QUALIFY_STAGES = new Set(["scoring", "qualifying", "saving"]);
const CHUNK = 150;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function strings(v: unknown, cap = 12): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, cap) : [];
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export function readCriteria(value: unknown): BriefCriteria | null {
  if (!isRecord(value)) return null;
  const segs = Array.isArray(value.proposed_segments) ? value.proposed_segments : [];
  return {
    interpreted: value.interpreted === true,
    summary: typeof value.summary === "string" ? value.summary : "",
    reasoning: typeof value.reasoning === "string" ? value.reasoning : "",
    targetCount: num(value.target_count),
    states: strings(value.states, 60),
    searchKeywords: strings(value.search_keywords),
    size: typeof value.size === "string" ? value.size : "",
    mustHave: strings(value.must_have),
    exclude: strings(value.exclude),
    decisionMakerTitles: strings(value.decision_maker_titles),
    proposedSegments: segs
      .filter(isRecord)
      .filter((s) => typeof s.name === "string" && s.name.trim())
      .map((s) => ({ name: String(s.name), why: typeof s.why === "string" ? s.why : "", fitScore: num(s.fit_score) ?? 0 }))
      .slice(0, 6),
    error: typeof value.error === "string" ? value.error : null,
  };
}

interface LeadLite {
  id: string;
  status: string;
  status_reason: string | null;
  email: string | null;
  do_not_contact: boolean | null;
  segment: string | null;
  fit_segment: string | null;
  fit_score: number | null;
  score: number | null;
  last_contacted_at: string | null;
  last_reply_at: string | null;
}

interface SegmentTally {
  leads: number;
  contacted: number;
  replies: number;
  rejectedByTeam: number;
  fitSum: number;
  fitN: number;
}

/** Segment status, in Explee's spirit (Scaling / Working / Paused) but from what our numbers can say. */
export function segmentStatus(t: Pick<SegmentResult, "leads" | "contacted" | "replies" | "rejectedByTeam">): SegmentResult["status"] {
  if (t.rejectedByTeam >= 3 && t.rejectedByTeam * 2 >= t.leads) return "needs_look";
  if (t.replies > 0) return "working";
  if (t.contacted > 0) return "testing";
  if (t.leads > 0) return "ready";
  return "proposed";
}

export function buildSegments(leads: LeadLite[], proposed: ProposedSegment[]): SegmentResult[] {
  const tally = new Map<string, SegmentTally>();
  for (const l of leads) {
    const name = l.fit_segment || l.segment || "Unclassified";
    const t = tally.get(name) ?? { leads: 0, contacted: 0, replies: 0, rejectedByTeam: 0, fitSum: 0, fitN: 0 };
    t.leads += 1;
    if (l.last_contacted_at || (l.status !== "new" && l.status_reason !== "Not a fit")) t.contacted += 1;
    if (l.last_reply_at || REPLIED.has(l.status)) t.replies += 1;
    if (l.status === "lost" && l.status_reason === "Not a fit") t.rejectedByTeam += 1;
    const fit = l.fit_score ?? l.score;
    if (fit !== null) {
      t.fitSum += fit;
      t.fitN += 1;
    }
    tally.set(name, t);
  }
  const out: SegmentResult[] = [];
  const seen = new Set<string>();
  for (const p of proposed) {
    const t = tally.get(p.name);
    const row = { leads: t?.leads ?? 0, contacted: t?.contacted ?? 0, replies: t?.replies ?? 0, rejectedByTeam: t?.rejectedByTeam ?? 0 };
    out.push({ name: p.name, fitScore: p.fitScore, fitFromBrief: true, ...row, status: segmentStatus(row) });
    seen.add(p.name);
  }
  const rest = [...tally.entries()]
    .filter(([name]) => !seen.has(name))
    .sort((a, b) => b[1].replies - a[1].replies || b[1].leads - a[1].leads)
    .map(([name, t]) => {
      const row = { leads: t.leads, contacted: t.contacted, replies: t.replies, rejectedByTeam: t.rejectedByTeam };
      return { name, fitScore: t.fitN ? Math.round(t.fitSum / t.fitN) : null, fitFromBrief: false, ...row, status: segmentStatus(row) };
    });
  return [...out, ...rest].slice(0, 12);
}

async function allLeadGenLeads(db: Untyped): Promise<LeadLite[]> {
  const rows: LeadLite[] = [];
  const page = 1000;
  for (let from = 0; from < 20000; from += page) {
    const { data, error } = await db
      .from("leads")
      .select("id, status, status_reason, email, do_not_contact, segment, fit_segment, fit_score, score, last_contacted_at, last_reply_at")
      .eq("source", AUTOMATED_LEAD_SOURCE)
      .order("id")
      .range(from, from + page - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as LeadLite[]));
    if (!data || data.length < page) break;
  }
  return rows;
}

/** Lead ids (of those given) already on a campaign that isn't cancelled: drafted, waiting or sent. */
async function onCampaigns(db: Untyped, ids: string[]): Promise<Set<string>> {
  const taken = new Set<string>();
  for (let i = 0; i < ids.length; i += CHUNK) {
    const { data, error } = await db
      .from("campaign_recipients")
      .select("lead_id, status, email_campaigns!inner(status)")
      .in("lead_id", ids.slice(i, i + CHUNK))
      .neq("status", "cancelled")
      .neq("email_campaigns.status", "cancelled");
    if (error) throw error;
    for (const r of (data ?? []) as { lead_id: string | null }[]) if (r.lead_id) taken.add(r.lead_id);
  }
  return taken;
}

async function recipientCount(db: Untyped, campaignStatuses: string[], status: string, rewrites = false): Promise<number> {
  let q = db
    .from("campaign_recipients")
    .select("id, email_campaigns!inner(status)", { count: "exact", head: true })
    .eq("status", status)
    .in("email_campaigns.status", campaignStatuses);
  if (rewrites) q = q.not("redraft_requested_at", "is", null);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

async function latestWriter(db: Untyped): Promise<WriterStatus | null> {
  // agent_runs has no demo copy; the demo just doesn't show the writer line.
  const { data, error } = await db
    .from("agent_runs")
    .select("status, decision, started_at")
    .eq("agent", "outreach-writer")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as { status: string; decision: string | null; started_at: string };
  return { status: row.status, decision: row.decision ?? "", at: row.started_at };
}

interface RunLite {
  id: string;
  status: string;
  stage: string | null;
  found: number;
  enriched: number;
  kept: number;
  excluded: number;
  started_at: string;
  brief: string | null;
  criteria: unknown;
}

export async function getLeadGenPipeline(client?: StoreClient): Promise<LeadGenPipeline> {
  const db = (await getStoreClient(client)) as unknown as Untyped;

  const [runsRes, leads, awaiting, drafting, scheduled, sent, writer, humanRes] = await Promise.all([
    db
      .from("lead_gen_runs")
      .select("id, status, stage, found, enriched, kept, excluded, started_at, brief, criteria")
      .order("started_at", { ascending: false })
      .limit(20),
    allLeadGenLeads(db),
    recipientCount(db, ["draft"], "pending"),
    recipientCount(db, ["draft"], "pending", true),
    recipientCount(db, ["scheduled", "sending", "paused"], "pending"),
    recipientCount(db, ["scheduled", "sending", "paused", "sent"], "sent"),
    latestWriter(db),
    db
      .from("leads")
      .select("id, business_name, segment, fit_segment, reject_reason, status_changed_at")
      .eq("status", "lost")
      .eq("status_reason", "Not a fit")
      .order("status_changed_at", { ascending: false, nullsFirst: false })
      .limit(12),
  ]);
  if (runsRes.error) throw runsRes.error;
  if (humanRes.error) throw humanRes.error;
  const runs = (runsRes.data ?? []) as RunLite[];
  const run = runs[0] ?? null;
  const live = run && (run.status === "queued" || run.status === "running") ? run : null;

  // Candidates the latest run judged: rejected ones with their reasons.
  let rejections: CandidateRejection[] = [];
  let rejected = run?.excluded ?? 0;
  let keptCount = run?.kept ?? 0;
  const reasonCounts = new Map<string, number>();
  if (run) {
    const { data, error, count } = await db
      .from("lead_gen_candidates")
      .select("id, business_name, city, state, rejection_reason, decided_at_stage, created_at", { count: "exact" })
      .eq("run_id", run.id)
      .eq("verdict", "rejected")
      .order("created_at", { ascending: false })
      .limit(400);
    if (error) throw error;
    const rows = (data ?? []) as {
      id: string;
      business_name: string;
      city: string | null;
      state: string | null;
      rejection_reason: string | null;
      decided_at_stage: string;
      created_at: string;
    }[];
    if (count !== null && count > 0) rejected = count;
    for (const r of rows) {
      const key = (r.rejection_reason ?? "No reason recorded").replace(/\s*\(.*\)\s*$/, "");
      reasonCounts.set(key, (reasonCounts.get(key) ?? 0) + 1);
    }
    // The qualifier's and the prior-contact calls first: those are the ones worth reading.
    const rank = (s: string) => (s === "qualifying" ? 0 : s === "prior_contact" ? 1 : 2);
    rejections = [...rows]
      .sort((a, b) => rank(a.decided_at_stage) - rank(b.decided_at_stage))
      .slice(0, 12)
      .map((r) => ({
        id: r.id,
        businessName: r.business_name,
        place: [r.city, r.state].filter(Boolean).join(", "),
        reason: r.rejection_reason ?? "No reason recorded",
        stage: r.decided_at_stage,
        createdAt: r.created_at,
      }));
    const { count: keptRows } = await db
      .from("lead_gen_candidates")
      .select("id", { count: "exact", head: true })
      .eq("run_id", run.id)
      .eq("verdict", "qualified");
    if (keptRows) keptCount = keptRows;
  }

  // Lead stages: new lead-gen leads not yet on a campaign, by what they still need.
  const open = leads.filter((l) => l.status === "new" && !l.do_not_contact);
  const noEmail = open.filter((l) => !(l.email ?? "").trim());
  const withEmail = open.filter((l) => (l.email ?? "").trim());
  const taken = await onCampaigns(db, withEmail.map((l) => l.id));
  const waiting = withEmail.filter((l) => !taken.has(l.id));
  // The writer drafts only usable leads (score at least USABLE_MIN_SCORE); the rest wait here.
  const ready = waiting.filter((l) => (l.score ?? 0) >= USABLE_MIN_SCORE);

  const counts: Record<PipelineStage, number> = {
    // Only a search that is running now counts here; a finished one's totals are under "Latest search".
    researching: live && RESEARCH_STAGES.has(live.stage ?? "starting") ? live.found : 0,
    qualifying: live && QUALIFY_STAGES.has(live.stage ?? "") ? live.enriched : 0,
    finding_contacts: noEmail.length,
    verifying: ready.length,
    drafting: drafting,
    awaiting_approval: awaiting,
    scheduled,
    sent,
  };
  const active: PipelineStage[] = [];
  if (live && (live.status === "queued" || RESEARCH_STAGES.has(live.stage ?? "starting"))) active.push("researching");
  if (live && QUALIFY_STAGES.has(live.stage ?? "")) active.push("qualifying");
  if (drafting > 0 || writer?.status === "running") active.push("drafting");
  if (scheduled > 0) active.push("scheduled");

  const criteria = run ? readCriteria(run.criteria) : null;
  const latestBriefRun = runs.find((r) => (r.brief ?? "").trim());
  const humanRejections = ((humanRes.data ?? []) as {
    id: string;
    business_name: string;
    segment: string | null;
    fit_segment: string | null;
    reject_reason: string | null;
    status_changed_at: string | null;
  }[]).map((r) => ({
    id: r.id,
    businessName: r.business_name,
    segment: r.fit_segment || r.segment,
    reason: r.reject_reason,
    at: r.status_changed_at,
  }));

  return {
    counts,
    active,
    latest: run
      ? {
          id: run.id,
          status: run.status,
          stage: run.stage,
          brief: run.brief,
          criteria,
          found: run.found,
          checked: run.enriched,
          kept: keptCount,
          rejected,
          topReasons: [...reasonCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 5)
            .map(([reason, count]) => ({ reason, count })),
          startedAt: run.started_at,
        }
      : null,
    lastBrief: latestBriefRun?.brief ?? null,
    rejections,
    humanRejections,
    segments: buildSegments(leads, criteria?.proposedSegments ?? []),
    writer,
    heldBack: waiting.length - ready.length,
  };
}

/** The person's optional why on "Not a fit" (leads.reject_reason). Never blocks the close itself. */
export async function saveRejectReason(client: StoreClient, id: string, reason: string): Promise<void> {
  const why = reason.replace(/\s+/g, " ").trim().slice(0, 500);
  const db = client as unknown as Untyped;
  const { error } = await db.from("leads").update({ reject_reason: why || null }).eq("id", id);
  if (error) console.error("reject reason not saved", id, error.message);
}
