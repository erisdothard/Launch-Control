import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { sendAsAccount, type SendResult } from "@/lib/email/send";
import { primaryOutlookAccount } from "@/lib/email/outlookAccount";
import { AUTOMATION_SENDER, startOfTeamDay } from "@/lib/email/teamDay";
import { claimDraft, markDraft } from "@/lib/store/drafts";
import { outboundHalt } from "@/lib/agents/halt";
import { emailConfig } from "@/lib/email/config";
import { sendWindowProgress } from "@/lib/email/sendWindow";
import { queuedAllowance } from "@/lib/email/queuePace";
import { capToday, getMailboxLimits, getSendSettings } from "@/lib/store/sendSettings";

// Sends the follow-up drafts the worker wrote (tools/leadgen/leadgen/automation.py), when the team
// has switched automatic sending on in Settings. The worker calls this every pass with
// AUTOMATION_SECRET; nothing else can reach it. Replies are never sent from here: a person sends those.
// It also sends the hand-written follow-ups a person queued with "Send all" on the Follow-ups page,
// whether or not automatic sending is on: a few per pass, spread across the sending hours and within
// each address's own daily limit, so a big batch never leaves in one burst.
const SENT_BY = AUTOMATION_SENDER;

function authorized(request: NextRequest): boolean {
  const secret = process.env.AUTOMATION_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

// A draft touched this recently is skipped this run: it may be mid-edit.
const EDIT_QUIET_MS = 15 * 60_000;
// Pause between two queued follow-ups from the same pass.
const QUEUED_GAP_MS = 3_000;

type Admin = NonNullable<ReturnType<typeof createServiceRoleClient>>;
type LeadGate = { awaiting: string | null; do_not_contact: boolean; status: string } | null;

/** The mailbox the lead's thread is on, if it is still active; otherwise the primary one. */
async function threadAccountFor(admin: Admin, leadId: string, primaryId: string | undefined): Promise<string | undefined> {
  const { data: lastOut } = await admin
    .from("email_messages")
    .select("account_id, email_accounts(status)")
    .eq("lead_id", leadId)
    .eq("direction", "out")
    .eq("status", "sent")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const thread = lastOut as unknown as { account_id: string | null; email_accounts: { status: string } | null } | null;
  return thread?.account_id && thread.email_accounts?.status === "active" ? thread.account_id : primaryId;
}

/** Why a follow-up should no longer go to this lead, or null when it still should. */
function stopReason(lead: LeadGate): string | null {
  if (!lead) return "The lead was deleted.";
  if (lead.do_not_contact) return "They asked not to be contacted.";
  if (lead.awaiting !== "them") return "They wrote back after this was queued.";
  if (lead.status === "converted" || lead.status === "lost") return "The lead was closed after this was queued.";
  return null;
}

/** Hand-written follow-ups queued with "Send all": a few per address per pass, within its daily limit. */
async function sendQueued(admin: Admin): Promise<{ sent: number; failed: number; waiting: number }> {
  const out = { sent: 0, failed: 0, waiting: 0 };
  const [sendSettings, limits] = await Promise.all([getSendSettings(admin), getMailboxLimits(admin)]);
  const now = new Date();
  const progress = sendWindowProgress(now, emailConfig.teamTimeZone, sendSettings.window);
  const { data: queued, error } = await admin
    .from("email_drafts")
    .select("id, lead_id, to_address, subject, body_text, queued_by, leads(awaiting, do_not_contact, status)")
    .eq("status", "pending")
    .eq("kind", "follow_up")
    .not("queued_at", "is", null)
    .order("queued_at", { ascending: true })
    .limit(200);
  if (error || !queued?.length) return out;
  out.waiting = queued.length;
  if (progress === null) return out;

  const primary = await primaryOutlookAccount();
  const dayStart = startOfTeamDay(now);
  const allowance = new Map<string, number>();
  async function roomFor(accountId: string): Promise<number> {
    if (!allowance.has(accountId)) {
      const { count, error: countError } = await admin
        .from("email_messages")
        .select("id", { count: "exact", head: true })
        .eq("account_id", accountId)
        .eq("direction", "out")
        .eq("status", "sent")
        .gte("created_at", dayStart);
      // Can't count today's sends from this address: send nothing from it this pass.
      allowance.set(accountId, countError ? 0 : queuedAllowance({ cap: capToday(limits, accountId, now), sentToday: count ?? 0, progress }));
    }
    return allowance.get(accountId) ?? 0;
  }

  for (const d of queued) {
    const stop = stopReason((d as unknown as { leads: LeadGate }).leads);
    if (stop) {
      await markDraft(d.id, { status: "discarded", error: stop }, admin);
      out.waiting -= 1;
      continue;
    }
    const accountId = await threadAccountFor(admin, d.lead_id, primary?.id);
    if (!accountId || (await roomFor(accountId)) <= 0) continue;
    const sentBy = d.queued_by ?? SENT_BY;
    if (!(await claimDraft(d.id, sentBy, admin))) continue;
    if (out.sent + out.failed > 0) await new Promise((r) => setTimeout(r, QUEUED_GAP_MS));
    const result = await sendAsAccount({ leadId: d.lead_id, accountId, to: d.to_address, subject: d.subject, body: d.body_text, sentBy })
      .catch((err: unknown): SendResult => ({ ok: false, error: err instanceof Error ? err.message : "Send failed" }));
    allowance.set(accountId, (allowance.get(accountId) ?? 1) - 1);
    if (result.ok) {
      out.sent += 1;
      out.waiting -= 1;
    } else if (result.code === "opted_out") {
      await markDraft(d.id, { status: "discarded", error: result.error }, admin);
      out.waiting -= 1;
    } else {
      out.failed += 1;
      // Back in the queue with the reason; the next pass tries again.
      await markDraft(d.id, { status: "pending", error: result.error }, admin);
      if (result.code === "halted" || result.code === "daily_cap") break;
    }
  }
  return out;
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "not configured" }, { status: 500 });
  // The Guardian's halt: refuse the whole pass (423) so the worker logs it. Fails closed.
  const halt = await outboundHalt(admin);
  if (halt.halted) return NextResponse.json({ sent: 0, halted: true, error: halt.message }, { status: 423 });

  // A person approved these with "Send all", so they don't wait for automatic sending to be on.
  const queued = await sendQueued(admin).catch(() => ({ sent: 0, failed: 0, waiting: -1 }));

  const { data: settings } = await admin.from("automation_settings").select("auto_send_follow_ups, daily_send_cap").eq("id", true).maybeSingle();
  if (!settings?.auto_send_follow_ups) return NextResponse.json({ sent: queued.sent, queued, skipped: "automatic sending is off" });

  const { count: sentToday } = await admin
    .from("email_messages")
    .select("id", { count: "exact", head: true })
    .eq("sent_by", SENT_BY)
    .eq("status", "sent")
    .gte("created_at", startOfTeamDay());
  const room = Math.max(0, settings.daily_send_cap - (sentToday ?? 0));
  if (room === 0) return NextResponse.json({ sent: queued.sent, queued, skipped: "daily limit reached" });

  const { data: drafts, error } = await admin
    .from("email_drafts")
    .select("id, lead_id, to_address, subject, body_text, leads(awaiting, do_not_contact, status)")
    .eq("status", "pending")
    .eq("kind", "follow_up")
    // A person wrote it on the Leads page: it waits for their "Send all", never goes out on its own.
    .is("written_by", null)
    // Someone edited it recently (edits save as they type): leave it until they've finished.
    .lt("updated_at", new Date(Date.now() - EDIT_QUIET_MS).toISOString())
    .order("created_at", { ascending: true })
    .limit(room);
  if (error) return NextResponse.json({ error: "could not read drafts" }, { status: 500 });

  const primary = await primaryOutlookAccount();
  let sent = 0;
  const failed: { id: string; error: string }[] = [];
  const warnings: { id: string; warning: string }[] = [];
  for (const d of drafts ?? []) {
    const lead = (d as unknown as { leads: { awaiting: string | null; do_not_contact: boolean; status: string } | null }).leads;
    // Re-check at send time: they may have replied or opted out since the draft was written.
    if (!lead || lead.do_not_contact || lead.awaiting !== "them" || lead.status === "converted" || lead.status === "lost" || lead.status === "nurture") {
      await admin.from("email_drafts").update({ status: "discarded", updated_at: new Date().toISOString() }).eq("id", d.id).eq("status", "pending");
      continue;
    }
    // Stay on the mailbox the thread is on; otherwise Max's Outlook.
    const accountId = await threadAccountFor(admin, d.lead_id, primary?.id);
    if (!accountId) {
      failed.push({ id: d.id, error: "No active sending account." });
      continue;
    }
    // The same claim the Inbox and Today use: if Max is sending this draft right now, skip it.
    if (!(await claimDraft(d.id, SENT_BY, admin))) continue;
    const result = await sendAsAccount({
      leadId: d.lead_id,
      accountId,
      to: d.to_address,
      subject: d.subject,
      body: d.body_text,
      sentBy: SENT_BY,
    }).catch((err: unknown): SendResult => ({ ok: false, error: err instanceof Error ? err.message : "Send failed" }));
    if (result.ok) {
      // Claimed as sent already. A warning means it went out but the CRM copy didn't save.
      sent += 1;
      if (result.warning) warnings.push({ id: d.id, warning: result.warning });
    } else if (result.code === "opted_out") {
      // They can never be emailed: the draft is dropped, not retried every pass.
      await markDraft(d.id, { status: "discarded", error: result.error }, admin);
    } else {
      failed.push({ id: d.id, error: result.error });
      // Back in the queue with the reason, for a person or the next pass.
      await markDraft(d.id, { status: "pending", error: result.error }, admin);
      // Halted mid-pass: stop here; the rest wait until a person clears it.
      if (result.code === "halted") break;
    }
  }
  return NextResponse.json({ sent: sent + queued.sent, failed: failed.length + queued.failed, warnings: warnings.length, queued });
}
