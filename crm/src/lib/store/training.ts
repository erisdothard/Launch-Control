// Training (migration 20261204000002_training.sql): what the AI reads before it writes. One row per
// piece, in the sections of lib/training/sections.ts. The worker loads the same rows for every first
// email, reply and follow-up (tools/leadgen/leadgen/training.py). "Previously approved emails" are not
// stored here: they are read from campaign_recipients, and starring one copies it in as a good
// example (source 'approved_email', source_ref = the recipient id). Runs as the signed-in team member
// (RLS); the demo points at demo.training_items through the same client.
import { getStoreClient, type StoreClient } from "./db";
import { renderRecipient, type MergeValues } from "@/lib/email/merge";
import { isExampleKind, isTrainingSection, type ExampleKind, type TrainingDraft, type TrainingSection } from "@/lib/training/sections";

export type TrainingSource = "manual" | "seed" | "correction" | "approved_email";

export interface TrainingItem {
  id: string;
  section: TrainingSection;
  title: string;
  body: string;
  note: string;
  kind: ExampleKind | null;
  industry: string;
  source: TrainingSource;
  sourceRef: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/** The most rows the page lists; far more than anyone will write by hand. */
const MAX_ITEMS = 1000;
const SELECT = "id, section, title, body, note, kind, industry, source, source_ref, created_by, created_at, updated_at";

type Row = {
  id: string;
  section: string;
  title: string;
  body: string;
  note: string;
  kind: string | null;
  industry: string;
  source: string;
  source_ref: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

const SOURCES: readonly TrainingSource[] = ["manual", "seed", "correction", "approved_email"];

function toItem(r: Row): TrainingItem | null {
  if (!isTrainingSection(r.section)) return null;
  return {
    id: r.id,
    section: r.section,
    title: r.title,
    body: r.body,
    note: r.note,
    kind: isExampleKind(r.kind) ? r.kind : null,
    industry: r.industry,
    source: (SOURCES as readonly string[]).includes(r.source) ? (r.source as TrainingSource) : "manual",
    sourceRef: r.source_ref,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function listTraining(client?: StoreClient): Promise<TrainingItem[]> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase.from("training_items").select(SELECT).order("created_at", { ascending: true }).limit(MAX_ITEMS);
  if (error) throw error;
  return (data ?? []).map((r) => toItem(r as Row)).filter((x): x is TrainingItem => x !== null);
}

export type SaveResult = { ok: true; id: string } | { ok: false; error: string };

export async function addTraining(
  draft: TrainingDraft,
  source: TrainingSource,
  createdBy: string | null,
  client?: StoreClient
): Promise<SaveResult> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase
    .from("training_items")
    .insert({ ...draft, source, created_by: createdBy })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: "Couldn't save it. Try again in a minute." };
  return { ok: true, id: data.id };
}

export async function updateTraining(id: string, draft: Omit<TrainingDraft, "section">, client?: StoreClient): Promise<SaveResult> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase.from("training_items").update(draft).eq("id", id).select("id");
  if (error) return { ok: false, error: "Couldn't save it. Try again in a minute." };
  if (!data?.length) return { ok: false, error: "That entry was deleted. Reload the page." };
  return { ok: true, id };
}

export async function deleteTraining(id: string, client?: StoreClient): Promise<void> {
  const supabase = await getStoreClient(client);
  const { error } = await supabase.from("training_items").delete().eq("id", id);
  if (error) throw error;
}

// --- previously approved emails -----------------------------------------------------------------

export interface ApprovedEmail {
  /** campaign_recipients.id */
  id: string;
  to: string;
  company: string;
  industry: string;
  subject: string;
  body: string;
  /** "sent" once it went out; "approved" while it waits in a campaign. */
  state: "sent" | "approved";
  /** sent_at, else approved_at. */
  at: string;
  step: number;
  campaignId: string;
  campaignName: string;
  /** The good example this was starred as, if it was. */
  starredId: string | null;
}

/** The most approved emails the page lists, newest first. */
export const APPROVED_PAGE_SIZE = 60;

type RecipientRow = {
  id: string;
  email: string;
  merge: unknown;
  subject_override: string | null;
  body_override: string | null;
  status: string;
  step: number | null;
  sent_at: string | null;
  approved_at: string | null;
  created_at: string;
  campaign_id: string;
  email_campaigns: { name: string | null; subject: string; body_text: string } | null;
  leads: { business_name: string | null; segment: string | null } | null;
};

const RECIPIENT_SELECT =
  "id, email, merge, subject_override, body_override, status, step, sent_at, approved_at, created_at, campaign_id, email_campaigns(name, subject, body_text), leads(business_name, segment)";

function mergeOf(v: unknown): MergeValues {
  if (!v || typeof v !== "object") return {};
  const out: MergeValues = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) if (typeof val === "string") out[k] = val;
  return out;
}

function toApproved(r: RecipientRow, starred: Map<string, string>): ApprovedEmail {
  const c = r.email_campaigns;
  const shown = renderRecipient({ subjectOverride: r.subject_override, bodyOverride: r.body_override, merge: mergeOf(r.merge) }, c?.subject ?? "", c?.body_text ?? "");
  return {
    id: r.id,
    to: r.email,
    company: r.leads?.business_name ?? mergeOf(r.merge).company ?? "",
    industry: r.leads?.segment ?? "",
    subject: shown.subject,
    body: shown.body,
    state: r.status === "sent" ? "sent" : "approved",
    at: r.sent_at ?? r.approved_at ?? r.created_at,
    step: r.step ?? 1,
    campaignId: r.campaign_id,
    campaignName: c?.name ?? "",
    starredId: starred.get(r.id) ?? null,
  };
}

/** Campaign emails a person approved or that went out, newest first, with which ones are starred. */
export async function listApprovedEmails(client?: StoreClient, limit = APPROVED_PAGE_SIZE): Promise<ApprovedEmail[]> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase
    .from("campaign_recipients")
    .select(RECIPIENT_SELECT)
    .or("approved_at.not.is.null,status.eq.sent")
    .order("sent_at", { ascending: false, nullsFirst: false })
    .order("approved_at", { ascending: false, nullsFirst: false })
    .limit(limit);
  if (error) throw error;
  const rows = (data ?? []) as unknown as RecipientRow[];
  const starred = new Map<string, string>();
  if (rows.length) {
    const { data: stars, error: starError } = await supabase
      .from("training_items")
      .select("id, source_ref")
      .in(
        "source_ref",
        rows.map((r) => r.id)
      );
    if (starError) throw starError;
    for (const s of stars ?? []) if (s.source_ref) starred.set(s.source_ref, s.id);
  }
  return rows.map((r) => toApproved(r, starred));
}

/** Copy an approved email into the good examples. Starring one already starred is a no-op. */
export async function starApprovedEmail(recipientId: string, createdBy: string | null, client?: StoreClient): Promise<SaveResult> {
  const supabase = await getStoreClient(client);
  const { data, error } = await supabase
    .from("campaign_recipients")
    .select(RECIPIENT_SELECT)
    .eq("id", recipientId)
    .or("approved_at.not.is.null,status.eq.sent")
    .maybeSingle();
  if (error) return { ok: false, error: "Couldn't read that email. Try again in a minute." };
  if (!data) return { ok: false, error: "That email isn't approved or sent any more. Reload the page." };
  const email = toApproved(data as unknown as RecipientRow, new Map());
  const already = async () => (await supabase.from("training_items").select("id").eq("source_ref", recipientId).maybeSingle()).data;
  const found = await already();
  if (found) return { ok: true, id: found.id };
  const { data: made, error: insertError } = await supabase
    .from("training_items")
    .insert({
      section: "good_example",
      title: `${email.company || email.to}: ${email.step > 1 ? "follow-up" : "first email"}`.slice(0, 300),
      body: `Subject: ${email.subject}\n\n${email.body}`.slice(0, 8000),
      note: "",
      kind: email.step > 1 ? "follow_up" : "first_email",
      industry: email.industry.slice(0, 200),
      source: "approved_email",
      source_ref: recipientId,
      created_by: createdBy,
    })
    .select("id")
    .single();
  if (made) return { ok: true, id: made.id };
  // Starred twice at once: the unique index (training_items_source_ref) let one through.
  const raced = insertError?.code === "23505" ? await already() : null;
  return raced ? { ok: true, id: raced.id } : { ok: false, error: "Couldn't star it. Try again in a minute." };
}

export async function unstarApprovedEmail(recipientId: string, client?: StoreClient): Promise<void> {
  const supabase = await getStoreClient(client);
  const { error } = await supabase.from("training_items").delete().eq("source_ref", recipientId).eq("source", "approved_email");
  if (error) throw error;
}
