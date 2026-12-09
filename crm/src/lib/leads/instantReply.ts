import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { isDemoMode } from "@/lib/demo/mode";
import { findOptOut, optOutMessage } from "@/lib/email/optOut";
import { sendEmail } from "@/lib/email/send";
import { logActivity } from "@/lib/store/activity";
import { bookingLinkFor } from "@/lib/booking/server";
import { buildReplyPrompt, checkReply, composeReply, replySubject, type ReplyContext } from "./instantReplyCore";
import type { NormalizedLead } from "./inboundCore";

// The instant first reply to a new dealer lead (dealer product, step 2). Runs after the lead is saved
// (lib/leads/intake.ts ingestLead), from the intake URL after its 200 and from the mailbox sweep.
// The intake point's settings (Settings > Lead intake, migration 20261208000004) decide what happens:
//   Instant reply on   written, checked (instantReplyCore.checkReply) and sent at once from the
//                      intake point's sending address;
//   Instant reply off  written and left as a pending reply draft, which Today shows on the lead.
// Anything in doubt becomes a draft with the reason: the check failed, the do-not-contact list
// couldn't be read, the outbound halt is on, the address hit its limit. Nothing ever goes out twice:
// the inbound_leads row is claimed first and a unique index allows one reply per lead.
// Every send still goes through sendEmail, so the halt, opt-outs and content check all apply; it is
// marked `inbound` so the cold-mail limit for new sending addresses doesn't hold it back.

type Db = SupabaseClient<Database>;
const untyped = (db: Db) => db as unknown as SupabaseClient;

export const REPLY_MODEL = "claude-sonnet-5-5";
const SENT_BY = "instant-reply";
const UNIQUE_VIOLATION = "23505";
const MODEL_TIMEOUT_MS = 45_000;

interface EndpointSettings {
  id: string;
  autoReply: boolean;
  dealerName: string;
  sendAccountId: string | null;
  replyNote: string;
}

interface EndpointRow {
  id: string;
  auto_reply: boolean | null;
  dealer_name: string | null;
  send_account_id: string | null;
  reply_note: string | null;
}

const toSettings = (r: EndpointRow): EndpointSettings => ({
  id: r.id,
  autoReply: r.auto_reply === true,
  dealerName: (r.dealer_name ?? "").trim(),
  sendAccountId: r.send_account_id,
  replyNote: r.reply_note ?? "",
});

const ENDPOINT_COLUMNS = "id, auto_reply, dealer_name, send_account_id, reply_note";

/**
 * The intake point whose settings answer this lead: the one it was posted to, or for a lead found in
 * a synced mailbox, the one active intake point that sends from that mailbox (none or several: no
 * automatic reply, the lead waits in Today as before).
 */
async function settingsFor(db: Db, endpointId: string | null, mailbox: string | null): Promise<EndpointSettings | null> {
  const table = untyped(db).from("lead_intake_endpoints");
  if (endpointId) {
    const { data, error } = await table.select(ENDPOINT_COLUMNS).eq("id", endpointId).maybeSingle();
    if (error) throw error;
    return data ? toSettings(data as EndpointRow) : null;
  }
  if (!mailbox) return null;
  const { data, error } = await table.select(ENDPOINT_COLUMNS).eq("active", true).not("send_account_id", "is", null);
  if (error) throw error;
  const rows = (data ?? []) as EndpointRow[];
  if (rows.length === 0) return null;
  const { data: accounts, error: accountError } = await db.from("email_accounts").select("id, address, mailbox").in("id", rows.map((r) => r.send_account_id as string));
  if (accountError) throw accountError;
  const box = mailbox.toLowerCase();
  const inBox = new Set((accounts ?? []).filter((a) => (a.mailbox ?? a.address).toLowerCase() === box).map((a) => a.id));
  const matches = rows.filter((r) => r.send_account_id && inBox.has(r.send_account_id));
  return matches.length === 1 ? toSettings(matches[0]) : null;
}

/** The intake point that answers a lead (see settingsFor), for the text twin of the reply. */
export async function intakePointFor(db: Db, endpointId: string | null, mailbox: string | null): Promise<string | null> {
  return (await settingsFor(db, endpointId, mailbox))?.id ?? null;
}

type Outcome = { status: "sent" | "drafted" | "skipped" | "failed"; detail?: string | null; messageId?: string | null; draftId?: string | null };

async function record(db: Db, rowId: string, o: Outcome, onlyIfUnclaimed = false): Promise<void> {
  let q = untyped(db)
    .from("inbound_leads")
    .update({
      reply_status: o.status,
      reply_detail: o.detail ? o.detail.slice(0, 1000) : null,
      ...(o.status === "sent" && { replied_at: new Date().toISOString(), reply_message_id: o.messageId ?? null }),
      ...(o.draftId && { reply_draft_id: o.draftId }),
    })
    .eq("id", rowId);
  if (onlyIfUnclaimed) q = q.is("reply_status", null);
  const { error } = await q;
  if (error) console.error("[instant-reply] outcome not recorded", rowId, o.status, error.message);
}

/** Claims the arrival for the one reply its lead may get. False: already claimed, or the lead already has one. */
async function claim(db: Db, rowId: string): Promise<boolean> {
  const { data, error } = await untyped(db).from("inbound_leads").update({ reply_status: "sending" }).eq("id", rowId).is("reply_status", null).select("id");
  if (error?.code === UNIQUE_VIOLATION) {
    await record(db, rowId, { status: "skipped", detail: "This lead already had an automatic reply." }, true);
    return false;
  }
  if (error) throw error;
  return (data ?? []).length > 0;
}

async function writeReply(ctx: ReplyContext): Promise<string> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("The reply writer isn't set up (ANTHROPIC_API_KEY is missing).");
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: MODEL_TIMEOUT_MS });
  const { system, user } = buildReplyPrompt(ctx);
  const msg = await client.messages.create({ model: REPLY_MODEL, max_tokens: 2000, system, messages: [{ role: "user", content: user }] });
  const text = msg.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim();
  if (!text) throw new Error(`The reply writer returned nothing (${msg.stop_reason ?? "no reason given"}).`);
  return text;
}

async function saveDraft(db: Db, leadId: string, to: string, subject: string, body: string, reason: string | null): Promise<string> {
  const { data, error } = await db
    .from("email_drafts")
    .insert({ lead_id: leadId, kind: "reply", to_address: to, subject, body_text: body, error: reason })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

export interface NewLeadReply {
  rowId: string;
  leadId: string;
  leadLabel: string;
  lead: NormalizedLead;
  endpointId: string | null;
  /** For a lead found in a synced mailbox: that mailbox, to find its intake point. */
  mailbox?: string | null;
}

/** Answers one new dealer lead, or leaves the answer as a draft. Never throws; the outcome is on its inbound_leads row. */
export async function replyToNewLead(db: Db, input: NewLeadReply): Promise<void> {
  const { rowId, leadId, lead } = input;
  try {
    // The demo has no service key, so intake never runs there; and the demo never sends.
    if (isDemoMode()) return;
    const settings = await settingsFor(db, input.endpointId, input.mailbox ?? null);
    if (!settings) {
      await record(db, rowId, { status: "skipped", detail: input.endpointId ? "The intake point is gone." : "No intake point sends from this mailbox, so no automatic reply." }, true);
      return;
    }
    if (!settings.dealerName) {
      await record(db, rowId, { status: "skipped", detail: "No dealer name is set on the intake point, so no automatic reply." }, true);
      return;
    }
    const to = lead.email.trim().toLowerCase();
    if (!to) {
      await record(db, rowId, { status: "skipped", detail: "The lead has no email address. Call them." }, true);
      return;
    }
    if (lead.resend) {
      await record(db, rowId, { status: "skipped", detail: "The source marked this lead as a resend." }, true);
      return;
    }
    if (!(await claim(db, rowId))) return;

    // Checked before writing: no reply, not even a draft, to someone on the do-not-contact list.
    let optOutUnknown = false;
    try {
      const block = await findOptOut(db, [to], leadId, { cold: false });
      if (block) {
        await record(db, rowId, { status: "skipped", detail: optOutMessage(block) });
        return;
      }
    } catch {
      optOutUnknown = true;
    }

    // Booking link on: the reply's next step is the lead's own booking page (null when it is off).
    const bookingLink = await bookingLinkFor(db, leadId, settings.id);
    const ctx: ReplyContext = { lead, dealerName: settings.dealerName, replyNote: settings.replyNote, bookingLink };
    let body: string;
    try {
      body = composeReply(await writeReply(ctx), settings.dealerName);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error("[instant-reply] not written", rowId, message);
      await record(db, rowId, { status: "failed", detail: `Not written: ${message}` });
      return;
    }
    const subject = replySubject(ctx);
    const check = checkReply(subject, body, ctx);

    const holdBack = !settings.autoReply
      ? null
      : !check.ok
        ? `Not sent automatically: ${check.reasons.join("; ")}. Check it before sending.`
        : !settings.sendAccountId
          ? "Not sent automatically: no sending address is set on the intake point."
          : optOutUnknown
            ? "Not sent automatically: the do-not-contact list couldn't be checked."
            : null;

    if (settings.autoReply && !holdBack && settings.sendAccountId) {
      const sent = await sendEmail({ accountId: settings.sendAccountId, to, subject, body, leadId, includeSignature: false, sentBy: SENT_BY, inbound: true });
      if (sent.ok) {
        await record(db, rowId, { status: "sent", detail: sent.warning ?? null, messageId: sent.id ?? null });
        await logActivity({ entityType: "lead", entityId: leadId, entityLabel: input.leadLabel, action: "updated", detail: "instant reply sent" }, db);
        return;
      }
      if (sent.code === "opted_out") {
        await record(db, rowId, { status: "skipped", detail: sent.error });
        return;
      }
      const draftId = await saveDraft(db, leadId, to, subject, body, `Not sent automatically: ${sent.error}`);
      await record(db, rowId, { status: "drafted", detail: sent.error, draftId });
      return;
    }

    // Off, or held back: a person sees it on the lead in Today, with the reason when there is one.
    const reason = holdBack ?? (check.ok ? null : `Check before sending: ${check.reasons.join("; ")}.`);
    const draftId = await saveDraft(db, leadId, to, subject, body, reason);
    await record(db, rowId, { status: "drafted", detail: reason ?? "Instant reply is off: drafted for a person.", draftId });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[instant-reply] failed", rowId, message);
    await record(db, rowId, { status: "failed", detail: `Reply not handled: ${message}` });
  }
}
