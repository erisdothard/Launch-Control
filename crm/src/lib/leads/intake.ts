import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { todayISO } from "@/lib/leads/followUp";
import {
  leadNote,
  leadSourceLabel,
  looksLikeAdf,
  maskSensitive,
  parsedForLog,
  parseInboundEmail,
  type InboundAttachment,
  type NormalizedLead,
  type ParseResult,
} from "@/lib/leads/inboundLead";
import { logActivity } from "@/lib/store/activity";
import { createLead, findDuplicateLead, findLeadByPhone } from "@/lib/store/leads";
import { intakePointFor, replyToNewLead } from "./instantReply";
import { recordSourceConsent, textNewLead } from "./instantText";

// Where an inbound dealer lead becomes a CRM lead. Two ways in share this file and the parser:
//   the intake URL   app/api/leads/intake/[token]/route.ts  (recordInbound, then ingestLead after the 200)
//   a synced mailbox sweepMailboxLeads, run after each Outlook sync (lib/email/outlookSync.ts)
// Every arrival is written to inbound_leads first, raw payload included, so a lead that fails to
// parse or to save is still on file. A known email or phone gets the lead added to its notes instead
// of a second record, as the website inquiry route does.

type Db = SupabaseClient<Database>;
const untyped = (db: Db) => db as unknown as SupabaseClient;

const MAX_RAW = 1_000_000;
const NEXT_ACTION = "Reply to dealer lead";
const UNIQUE_VIOLATION = "23505";

export interface RecordInput {
  endpointId: string | null;
  channel: "webhook" | "mailbox";
  emailMessageId?: string | null;
  result: ParseResult;
  /** The payload as received; stored (masked) when nothing could be parsed from it. */
  raw: string;
}

export interface Recorded {
  rowId: string;
  lead: NormalizedLead | null;
}

export interface RecordOutcome {
  recorded: Recorded[];
  /** Leads the source had already sent (same id on the same intake point): not stored again. */
  duplicates: number;
}

/** Logs an arrival to inbound_leads: one row per lead, or one row with the error. */
export async function recordInbound(db: Db, input: RecordInput): Promise<RecordOutcome> {
  const base = { endpoint_id: input.endpointId, channel: input.channel };
  const table = untyped(db).from("inbound_leads");
  if (!input.result.ok) {
    const { data, error } = await table
      .insert({ ...base, email_message_id: input.emailMessageId ?? null, format: input.result.format, raw: maskSensitive(input.raw).slice(0, MAX_RAW), error: input.result.error.slice(0, 2000), processed_at: new Date().toISOString() })
      .select("id")
      .single();
    if (error) throw error;
    return { recorded: [{ rowId: (data as { id: string }).id, lead: null }], duplicates: 0 };
  }
  const recorded: Recorded[] = [];
  let duplicates = 0;
  for (const [i, lead] of input.result.leads.entries()) {
    const { data, error } = await table
      .insert({
        ...base,
        // The message index is unique: only the first lead of a message carries it.
        email_message_id: i === 0 ? (input.emailMessageId ?? null) : null,
        format: lead.format,
        external_id: lead.externalId,
        parsed: parsedForLog(lead),
        raw: lead.raw.slice(0, MAX_RAW),
      })
      .select("id")
      .single();
    if (error?.code === UNIQUE_VIOLATION) {
      duplicates += 1;
      continue;
    }
    if (error) throw error;
    recorded.push({ rowId: (data as { id: string }).id, lead });
  }
  return { recorded, duplicates };
}

export interface Ingested {
  leadId: string;
  /** Who the lead is, as the CRM shows it. */
  label: string;
  /** A new CRM lead, as opposed to an arrival added to one already on file. */
  created: boolean;
}

/** Creates or matches the CRM lead for one logged arrival and links the two. Never throws. */
export async function ingestLead(db: Db, rowId: string, lead: NormalizedLead): Promise<Ingested | null> {
  const log = untyped(db).from("inbound_leads");
  try {
    const today = todayISO();
    const note = leadNote(lead, today);
    let existing = lead.email ? await findDuplicateLead({ email: lead.email }, db) : null;
    if (!existing && lead.phone) existing = await findLeadByPhone(lead.phone, db);

    let leadId: string;
    let label: string;
    if (existing) {
      const { error } = await db
        .from("leads")
        .update({
          notes: existing.notes ? `${existing.notes}\n\n${note}` : note,
          follow_up_on: today,
          next_action: NEXT_ACTION,
          // Fill what the record was missing; never overwrite what the team typed.
          ...(!existing.phone && lead.phone && { phone: lead.phone }),
          ...(!existing.email && lead.email && { email: lead.email }),
        })
        .eq("id", existing.id);
      if (error) throw error;
      await logActivity({ entityType: "lead", entityId: existing.id, entityLabel: existing.businessName, action: "updated", detail: `new ${leadSourceLabel(lead).toLowerCase()}` }, db);
      leadId = existing.id;
      label = existing.businessName;
    } else {
      const created = await createLead(
        { businessName: lead.name || lead.email || lead.phone, contactName: lead.name, email: lead.email, phone: lead.phone, source: leadSourceLabel(lead), notes: note },
        db,
      );
      const { error } = await db.from("leads").update({ follow_up_on: today, next_action: NEXT_ACTION }).eq("id", created.id);
      if (error) console.error("[lead-intake] follow-up date not set", created.id, error.message);
      leadId = created.id;
      label = created.businessName;
    }
    const { error } = await log.update({ lead_id: leadId, processed_at: new Date().toISOString(), error: null }).eq("id", rowId);
    if (error) console.error("[lead-intake] log not linked", rowId, error.message);
    return { leadId, label, created: !existing };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[lead-intake] lead not saved", rowId, message);
    await log.update({ error: `Not saved as a lead: ${message}`.slice(0, 2000), processed_at: new Date().toISOString() }).eq("id", rowId);
    return null;
  }
}

/**
 * ingestLead, then the instant first reply for a lead that is new to the CRM (instantReply.ts). A
 * known person's new arrival only lands on their lead: someone may already be talking to them.
 * Resends never get here (recordInbound drops them). Never throws.
 */
export async function ingestAndReply(db: Db, rowId: string, lead: NormalizedLead, from: { endpointId: string | null; mailbox?: string | null }): Promise<Ingested | null> {
  const saved = await ingestLead(db, rowId, lead);
  if (!saved) return null;
  if (saved.created) {
    await replyToNewLead(db, { rowId, leadId: saved.leadId, leadLabel: saved.label, lead, endpointId: from.endpointId, mailbox: from.mailbox ?? null });
    // Its text twin (step 4): only with Texting on and SMS consent from the source; else email only.
    try {
      const endpointId = await intakePointFor(db, from.endpointId, from.mailbox ?? null);
      if (endpointId) await textNewLead(db, { leadId: saved.leadId, leadLabel: saved.label, lead, endpointId });
    } catch (err) {
      console.error("[lead-intake] instant text skipped", rowId, err instanceof Error ? err.message : err);
    }
  } else {
    // No automatic text to a known person, but a source's explicit SMS opt-in is still kept on file.
    if (from.endpointId) await recordSourceConsent(db, from.endpointId, saved.leadId, lead);
    const { error } = await untyped(db)
      .from("inbound_leads")
      .update({ reply_status: "skipped", reply_detail: "Already a lead on file: added to its notes, no automatic reply." })
      .eq("id", rowId)
      .is("reply_status", null);
    if (error) console.error("[lead-intake] reply outcome not recorded", rowId, error.message);
  }
  return saved;
}

// --- Mailbox sweep -------------------------------------------------------------------------------

const GRAPH = "https://graph.microsoft.com/v1.0";
/** How far back the sweep looks. The sync runs every few minutes; this covers a quiet weekend. */
const SWEEP_DAYS = 4;
const MAX_ATTACHMENT_BYTES = 1_000_000;

interface StoredAttachment {
  name?: string;
  type?: string;
  size?: number;
  provider_id?: string;
}

interface MessageRow {
  id: string;
  provider_message_id: string | null;
  from_address: string;
  subject: string;
  body_text: string;
  attachments: unknown;
  created_at: string;
}

const leadFile = (a: StoredAttachment) => /\.(xml|adf|json)$/i.test(a.name ?? "") || /(xml|json)/i.test(a.type ?? "");

/** Whether a stored message may carry an ADF or LeadFlow lead (cheap check before asking Graph). */
function candidate(m: MessageRow): boolean {
  const files = Array.isArray(m.attachments) ? (m.attachments as StoredAttachment[]) : [];
  return /^\s*leadflow\s*$/i.test(m.subject) || looksLikeAdf(m.body_text ?? "") || files.some(leadFile);
}

async function graphJson(token: string, url: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'IdType="ImmutableId", outlook.body-content-type="text"' }, cache: "no-store" });
  if (!res.ok) throw new Error(`Graph ${res.status}`);
  return (await res.json()) as Record<string, unknown>;
}

/**
 * Finds ADF and LeadFlow emails among recent inbound mail and makes them leads (ordinary mail is
 * never touched: structuredOnly). Reads email_messages rather than the Graph delta, so it catches
 * mail whichever sync stored it (this CRM's or the worker's). Each message is swept once: its
 * inbound_leads row (lead or error) is the marker. Returns how many leads it saved.
 */
export async function sweepMailboxLeads(db: Db, token: string, mailbox: string): Promise<number> {
  const since = new Date(Date.now() - SWEEP_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await db
    .from("email_messages")
    .select("id, provider_message_id, from_address, subject, body_text, attachments, created_at")
    .eq("direction", "in")
    .eq("provider", "outlook")
    .gte("created_at", since)
    .order("created_at", { ascending: true })
    .limit(500);
  if (error) throw error;
  const candidates = ((data ?? []) as MessageRow[]).filter((m) => m.provider_message_id && candidate(m));
  if (candidates.length === 0) return 0;

  const { data: done, error: doneError } = await untyped(db).from("inbound_leads").select("email_message_id").in("email_message_id", candidates.map((m) => m.id));
  if (doneError) throw doneError;
  const swept = new Set(((done ?? []) as { email_message_id: string }[]).map((r) => r.email_message_id));

  const box = encodeURIComponent(mailbox);
  let saved = 0;
  for (const m of candidates.filter((c) => !swept.has(c.id))) {
    const messageUrl = `${GRAPH}/users/${box}/messages/${m.provider_message_id}`;
    let text = m.body_text ?? "";
    const attachments: InboundAttachment[] = [];
    try {
      // The stored body had quoted text stripped for the inbox; read the whole body again.
      if (looksLikeAdf(text) || /^\s*\{/.test(text)) {
        const full = await graphJson(token, `${messageUrl}?$select=body`);
        const body = full?.body as { content?: string } | undefined;
        text = body?.content ?? text;
      }
      const files = (Array.isArray(m.attachments) ? (m.attachments as StoredAttachment[]) : []).filter((a) => a.provider_id && leadFile(a) && (a.size ?? 0) <= MAX_ATTACHMENT_BYTES);
      for (const a of files.slice(0, 5)) {
        const item = await graphJson(token, `${messageUrl}/attachments/${a.provider_id}`);
        const bytes = typeof item?.contentBytes === "string" ? item.contentBytes : "";
        attachments.push({ filename: a.name ?? "", contentType: (a.type ?? "").toLowerCase(), content: Buffer.from(bytes, "base64").toString("utf8") });
      }
    } catch (err) {
      // Graph had a bad moment: leave the message unswept so the next sync tries again.
      console.error("[lead-intake] mailbox message not read", m.id, err instanceof Error ? err.message : err);
      continue;
    }

    const result = parseInboundEmail(
      { from: m.from_address, replyTo: "", subject: m.subject, date: m.created_at, text, html: "", attachments },
      { structuredOnly: true },
    );
    const raw = attachments.map((a) => a.content).join("\n\n") || text;
    try {
      const { recorded } = await recordInbound(db, { endpointId: null, channel: "mailbox", emailMessageId: m.id, result, raw });
      for (const r of recorded) if (r.lead && (await ingestAndReply(db, r.rowId, r.lead, { endpointId: null, mailbox }))) saved += 1;
    } catch (err) {
      console.error("[lead-intake] mailbox lead not logged", m.id, err instanceof Error ? err.message : err);
    }
  }
  return saved;
}
