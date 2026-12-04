import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { sendEmail, type SendResult } from "@/lib/email/send";
import { isAutoReply, isHardBounce, isSenderProblem } from "@/lib/email/deliverability";
import { findOptOut } from "@/lib/email/optOut";
import { leakedInstruction } from "@/lib/email/contentCheck";
import { undeliverableReason } from "@/lib/email/verifyAddress";
import { outboundHalt } from "@/lib/agents/halt";
import { emailConfig, outlookAppOnly } from "@/lib/email/config";
import { renderMerge } from "@/lib/email/merge";
import { replySubject } from "@/lib/email/text";
import { startOfTeamDay } from "@/lib/email/teamDay";
import { sendWindowProgress } from "@/lib/email/sendWindow";
import { toAttachments, toFollowUpSteps, toMerge } from "@/lib/store/campaigns";
import { capToday, getMailboxLimits, getSendSettings } from "@/lib/store/sendSettings";
import { campaignBounceCounts, campaignPeers, factsFromMerge, queueVerdictFor, type CampaignPeer } from "@/lib/store/sendGuards";
import { approvalBlock, bouncePause, BOUNCE_CHECK_FAILED, finishedAtCap, heldBackReason, isAgentCampaign, maxLeadsLeft, NOT_APPROVED } from "@/lib/campaigns/sendChecks";
import { queueHoldNote, queueSkipReason, type QueueVerdict } from "@/lib/campaigns/queueConflict";
import { recipientMixUp } from "@/lib/email/recipientCheck";
import type { Database, Json } from "@/lib/supabase/types";
import type { SupabaseClient } from "@supabase/supabase-js";

// The mass email engine. The worker (tools/leadgen/leadgen/campaigns.py) calls this once a minute
// with AUTOMATION_SECRET. Each call:
//   1. marks recipients who replied (an inbound email from their address after we wrote), and
//      suppresses the address for good when the reply is an opt-out;
//   2. sends up to each campaign's per-minute pace of pending first emails, one email per person;
//   3. sends due automatic follow-ups to people who haven't replied;
//   4. marks a campaign sent when nobody is left pending.
// Every send re-checks the send gate (send_block_reason: unsubscribes, bounces, do-not-contact, the
// suppression list) right before it goes; first emails are cold, so existing relationships and
// companies already in a conversation stop them too, and they re-check that the address's domain
// accepts mail (lib/email/verifyAddress.ts). Every rendered email is checked for text an AI or a
// template left in it (lib/email/contentCheck.ts) before it is sent.
//
// The sender's own checks on a first email, independent of whatever wrote it (Max's Nov 25 list,
// section 9). Each one that fails marks the recipient skipped with a plain reason:
//   * approved: an email on a batch the AI wrote goes only with a person's approval stamp;
//   * one email at a time: the address has nothing else queued in another campaign, no unanswered
//     campaign email with a follow-up still to come, no email another campaign sent while this one
//     waited, and no draft waiting in the Inbox. When the email in the way belongs to a campaign that
//     is paused or at its maximum, this one is not skipped: it stays queued with a note saying what it
//     is waiting for, and is asked about again on later passes;
//   * right person: the email doesn't name another company, or greet another person, on the same list.
// And on the campaign: it pauses when too many of its emails bounce (the rate, not only the mail
// server's words). Once it has emailed its own maximum number of people it finishes: the emails
// still queued are marked held back with the reason, so they stop holding up other campaigns.
// Hours and limits are settings: the team's sending window (automation_settings) and each address's
// daily limit with its optional gradual increase (email_accounts), read every pass.
export const maxDuration = 60;

const SENT_BY = "campaign";
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;
/** Microsoft 365 throttles mailboxes that burst; never more than this per mailbox per minute. */
const ACCOUNT_PER_MINUTE = 30;
/** A campaign with no daily_limit stored (rows from before the column) sends this many a weekday. */
const DEFAULT_DAILY_LIMIT = 20;
/** Stop starting new sends after this long so the call ends inside its time limit. */
const TIME_BUDGET_MS = 45_000;
/** A claimed send with no result after this long was interrupted; don't risk sending it twice. */
const STUCK_MS = 10 * MINUTE_MS;
const REPLY_WINDOW_DAYS = 90;
/** PostgREST returns at most 1000 rows a request. */
const PAGE = 1000;
/** Emails waiting on another campaign that are asked about again each pass, per campaign. */
const HELD_RECHECK = 25;

type Admin = SupabaseClient<Database>;

interface CampaignRow {
  id: string;
  status: string;
  account_id: string | null;
  subject: string;
  body_text: string;
  attachments: Database["public"]["Tables"]["email_campaigns"]["Row"]["attachments"];
  scheduled_at: string | null;
  started_at: string | null;
  per_minute: number;
  daily_limit: number | null;
  follow_up_after_days: number | null;
  follow_up_subject: string | null;
  follow_up_body: string | null;
  more_follow_ups: Json;
  include_signature: boolean;
  created_at: string;
  created_by: string | null;
  /** From migration 20261205000012; absent on a database it hasn't reached. */
  max_leads?: number | null;
  bounces_acknowledged?: number | null;
  /** From migration 20261021000041. */
  pause_reason?: string | null;
}

interface PendingRow {
  id: string;
  email: string;
  lead_id: string | null;
  merge: Json;
  subject_override: string | null;
  body_override: string | null;
  created_at: string;
  approved_at: string | null;
  error: string | null;
}

const PENDING_SELECT = "id, email, lead_id, merge, subject_override, body_override, created_at, approved_at, error";

function authorized(request: NextRequest): boolean {
  const secret = process.env.AUTOMATION_SECRET;
  const header = request.headers.get("authorization") ?? "";
  if (!secret || !header.startsWith("Bearer ")) return false;
  const given = Buffer.from(header.slice(7));
  const expected = Buffer.from(secret);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Stops a campaign because of a problem on our side (blocked, throttled, over the daily cap), with
 * the reason on the campaign. pause_reason arrives with migration 20261021000041; until it is
 * applied the pause still happens, just without the note.
 */
async function pauseCampaign(admin: Admin, id: string, reason: string): Promise<void> {
  const at = new Date().toISOString();
  const withReason = { status: "paused", pause_reason: reason.slice(0, 500), updated_at: at } as Database["public"]["Tables"]["email_campaigns"]["Update"];
  const { error } = await admin.from("email_campaigns").update(withReason).eq("id", id).in("status", ["scheduled", "sending"]);
  if (error) await admin.from("email_campaigns").update({ status: "paused", updated_at: at }).eq("id", id).in("status", ["scheduled", "sending"]);
}

/**
 * Says on a sending campaign that its bounce check could not run (so nothing is going out), or
 * takes that note off once the check works again. The campaign stays "sending": the next pass
 * tries again. Without the note it would sit there sending nothing with no reason shown.
 */
async function noteBounceCheck(admin: Admin, c: CampaignRow, failed: boolean): Promise<void> {
  if (failed === (c.pause_reason === BOUNCE_CHECK_FAILED)) return;
  const patch = { pause_reason: failed ? BOUNCE_CHECK_FAILED : null } as Database["public"]["Tables"]["email_campaigns"]["Update"];
  const q = admin.from("email_campaigns").update(patch).eq("id", c.id).eq("status", "sending");
  // Only ever clears its own note, never a reason something else wrote.
  const { error } = await (failed ? q : q.eq("pause_reason", BOUNCE_CHECK_FAILED));
  if (!error) c.pause_reason = failed ? BOUNCE_CHECK_FAILED : null;
}

/** A failed send that says nothing about the recipient: pause rather than fail them. */
function pausesCampaign(result: Extract<SendResult, { ok: false }>): boolean {
  return result.code === "daily_cap" || isSenderProblem(result.error);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Spread a minute's sends out rather than bursting them: 10 a minute goes about every 4 seconds. */
function gapFor(perMinute: number): number {
  return Math.min(5_000, Math.max(1_000, Math.floor(40_000 / Math.max(1, perMinute))));
}

// The same check sendEmail makes (lib/email/optOut.ts), asked first so the recipient is marked
// skipped with the reason instead of failed. cold: a first email. Undefined: couldn't check, leave
// them for the next pass.
async function blocked(admin: Admin, email: string, leadId: string | null, since: string | null, campaignId: string, cold = false): Promise<string | null | undefined> {
  const hit = await findOptOut(admin, [email], leadId, { cold, campaignId }).catch(() => undefined);
  if (hit === undefined) return undefined;
  if (!hit) {
    // Closed by hand (Not a fit) after they went on this list, or after its last email to them:
    // "follow-ups stop" has to hold here too. A lead already closed when someone chose to add it
    // (a win-back campaign to lost leads) is that person's call and still sends.
    if (!leadId || !since) return null;
    const { data: lead, error } = await admin.from("leads").select("status, status_reason, status_changed_at").eq("id", leadId).maybeSingle();
    if (error) return undefined;
    const closedSince = lead?.status === "lost" && Boolean(lead.status_changed_at) && Date.parse(lead.status_changed_at!) > Date.parse(since);
    return closedSince ? `Closed: ${lead!.status_reason || "not a fit"}` : null;
  }
  // The database's own sentence: "Unsubscribed", "On the suppression list (Acme)", ...
  return hit.reason;
}

async function suppress(admin: Admin, email: string, reason: "opt_out" | "bounce"): Promise<void> {
  await admin.from("email_suppressions").upsert({ email: email.toLowerCase(), reason }, { onConflict: "email", ignoreDuplicates: true });
}

/** Step 1: who replied. Returns how many recipients were newly marked. */
async function markReplies(admin: Admin, now: number): Promise<{ replied: number; optedOut: number }> {
  const since = new Date(now - REPLY_WINDOW_DAYS * DAY_MS).toISOString();
  const { data: waiting } = await admin
    .from("campaign_recipients")
    .select("id, email, sent_at")
    .eq("status", "sent")
    .is("replied_at", null)
    .gte("sent_at", since)
    .limit(5000);
  if (!waiting?.length) return { replied: 0, optedOut: 0 };

  const earliest = waiting.reduce((min, r) => (r.sent_at && r.sent_at < min ? r.sent_at : min), new Date(now).toISOString());
  const addresses = [...new Set(waiting.map((r) => r.email.toLowerCase()))];
  const inbound: { from_address: string; created_at: string; body_text: string; subject: string }[] = [];
  for (let i = 0; i < addresses.length; i += 50) {
    // ilike, not in(): stored addresses keep whatever case the sender used. The exact match below
    // (lowercased) discards anything the pattern's _ wildcard lets through.
    const anyOf = addresses
      .slice(i, i + 50)
      .map((a) => `from_address.ilike.${JSON.stringify(a.replace(/[\\%]/g, ""))}`)
      .join(",");
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await admin
        .from("email_messages")
        .select("from_address, created_at, body_text, subject")
        .eq("direction", "in")
        .or(anyOf)
        .gte("created_at", earliest)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      // An out-of-office isn't them answering.
      inbound.push(...data.filter((m) => !isAutoReply(m.subject)));
      if (data.length < PAGE) break;
    }
  }

  let replied = 0;
  let optedOut = 0;
  for (const r of waiting) {
    const reply = inbound.find((m) => m.from_address.toLowerCase() === r.email.toLowerCase() && r.sent_at && m.created_at > r.sent_at);
    if (!reply) continue;
    await admin.from("campaign_recipients").update({ replied_at: reply.created_at }).eq("id", r.id).is("replied_at", null);
    replied += 1;
    const { data: isOptOut } = await admin.rpc("is_opt_out", { body: reply.body_text });
    if (isOptOut) {
      await suppress(admin, r.email, "opt_out");
      optedOut += 1;
    }
  }
  return { replied, optedOut };
}

/** Claims a pending first email so two overlapping calls can never both send it. */
async function claimFirst(admin: Admin, id: string, at: string): Promise<boolean> {
  const { data } = await admin
    .from("campaign_recipients")
    .update({ sent_at: at })
    .eq("id", id)
    .eq("status", "pending")
    .is("sent_at", null)
    .select("id");
  return Boolean(data?.length);
}

interface FollowUpStepRow {
  days: number;
  subject: string;
  body: string;
}

/** A campaign's follow-ups in order: the first from its own columns, then more_follow_ups. */
function followUpSteps(c: CampaignRow): FollowUpStepRow[] {
  if (!c.follow_up_after_days || !c.follow_up_body?.trim()) return [];
  return [{ days: c.follow_up_after_days, subject: c.follow_up_subject ?? "", body: c.follow_up_body }, ...toFollowUpSteps(c.more_follow_ups)];
}

/**
 * Claims follow-up `k` (1-based) for one recipient: moves them from step k to k + 1 and stamps the
 * time, only if nobody else did first and they haven't replied. `previous` is the stamp it replaces
 * (null before the first follow-up), so two passes can never both send the same step.
 */
async function claimFollowUp(admin: Admin, id: string, k: number, previous: string | null, at: string): Promise<boolean> {
  let q = admin
    .from("campaign_recipients")
    .update({ follow_up_sent_at: at, step: k + 1 })
    .eq("id", id)
    .eq("step", k)
    .is("replied_at", null);
  q = previous ? q.eq("follow_up_sent_at", previous) : q.is("follow_up_sent_at", null);
  const { data } = await q.select("id");
  return Boolean(data?.length);
}

export async function POST(request: NextRequest) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "not configured" }, { status: 500 });

  const started = Date.now();
  const nowIso = () => new Date().toISOString();
  // held: emails left queued because another campaign's email to the same address is stuck.
  // heldBack: emails a campaign did not send because it reached its maximum. stalled: campaigns
  // that sent nothing this pass because their bounce check could not run.
  const out = { sent: 0, failed: 0, skipped: 0, followUps: 0, replied: 0, optedOut: 0, finished: 0, paused: 0, held: 0, heldBack: 0, stalled: 0 };
  // Where the one-click unsubscribe link in each email points: this CRM, as the worker reached it.
  const baseUrl = process.env.CRM_PUBLIC_URL || new URL(request.url).origin;

  // A claim with no result (the function was killed mid-send) is marked failed, never resent:
  // a duplicate email is worse than a missing one, and the error tells Max to check Sent Items.
  await admin
    .from("campaign_recipients")
    .update({ status: "failed", error: "Interrupted while sending. Check Sent Items before sending to them again." })
    .eq("status", "pending")
    .not("sent_at", "is", null)
    .lt("sent_at", new Date(started - STUCK_MS).toISOString());

  try {
    const r = await markReplies(admin, started);
    out.replied = r.replied;
    out.optedOut = r.optedOut;
  } catch {
    // Reply tracking failing must not stop sending; the next call tries again.
  }

  // The Guardian's halt: reply tracking above still runs, nothing is sent. Fails closed.
  const halt = await outboundHalt(admin);
  if (halt.halted) return NextResponse.json({ ...out, halted: true, error: halt.message }, { status: 423 });
  // Set when the halt lands while this pass is sending: un-claim and stop, never pause or fail anyone.
  let haltedMidPass: string | null = null;

  const { data: campaignRows, error } = await admin
    .from("email_campaigns")
    // Every column: max_leads and bounces_acknowledged exist only once their migration is applied.
    .select("*")
    .in("status", ["scheduled", "sending", "sent"])
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: "could not read campaigns" }, { status: 500 });
  const campaigns = (campaignRows ?? []) as unknown as CampaignRow[];
  if (campaigns.length === 0) return NextResponse.json(out);

  // The team's sending hours and each address's daily limit. Unreadable settings fall back to the
  // hours and limit used before they were settings (8 to 5, 40 a day), never to "no limit".
  const [sendSettings, mailboxLimits] = await Promise.all([getSendSettings(admin), getMailboxLimits(admin)]);

  const { data: accounts } = await admin.from("email_accounts").select("id, provider, status");
  const activeAccounts = new Set((accounts ?? []).filter((a) => a.status === "active" || (a.provider === "outlook" && a.status === "needs_reconnect" && outlookAppOnly())).map((a) => a.id));

  // Pace: what each campaign and each mailbox already sent in the last minute (claims included).
  // Read by time alone: listing every campaign's id in the request grows with each finished
  // campaign until the request is too long and the read fails.
  const minuteAgo = new Date(started - MINUTE_MS).toISOString();
  const { data: recentRows, error: recentError } = await admin
    .from("campaign_recipients")
    .select("campaign_id")
    .or(`sent_at.gt.${minuteAgo},follow_up_sent_at.gt.${minuteAgo}`)
    .limit(5000);
  // Can't tell what just went out, don't send: the pace limits would be working from nothing.
  if (recentError) return NextResponse.json({ ...out, error: "could not count the last minute's sends" }, { status: 500 });
  const recentByCampaign = new Map<string, number>();
  for (const r of recentRows ?? []) recentByCampaign.set(r.campaign_id, (recentByCampaign.get(r.campaign_id) ?? 0) + 1);
  const accountBudget = new Map<string, number>();
  for (const c of campaigns) {
    if (!c.account_id) continue;
    const used = recentByCampaign.get(c.id) ?? 0;
    accountBudget.set(c.account_id, (accountBudget.get(c.account_id) ?? ACCOUNT_PER_MINUTE) - used);
  }

  // Daily batches: nothing goes out on weekends or outside business hours (team time), and each
  // day's batch is spread across the window rather than sent in one burst. A new domain that sends a
  // whole list at once lands in spam.
  const windowAt = sendWindowProgress(new Date(started), emailConfig.teamTimeZone, sendSettings.window);
  if (windowAt === null) return NextResponse.json({ ...out, outsideHours: true });
  const dayStart = startOfTeamDay(new Date(started));
  const { data: todayRows, error: todayError } = await admin
    .from("campaign_recipients")
    .select("campaign_id, sent_at, follow_up_sent_at, email_campaigns!inner(account_id)")
    .or(`sent_at.gte.${dayStart},follow_up_sent_at.gte.${dayStart}`)
    .limit(5000);
  // Can't count today's sends, don't send: a missed batch is better than a burst.
  if (todayError) return NextResponse.json({ ...out, error: "could not count today's sends" }, { status: 500 });
  const todayByCampaign = new Map<string, number>();
  const todayByAccount = new Map<string, number>();
  for (const r of todayRows ?? []) {
    const n = (r.sent_at && r.sent_at >= dayStart ? 1 : 0) + (r.follow_up_sent_at && r.follow_up_sent_at >= dayStart ? 1 : 0);
    todayByCampaign.set(r.campaign_id, (todayByCampaign.get(r.campaign_id) ?? 0) + n);
    const account = (r.email_campaigns as unknown as { account_id: string | null } | null)?.account_id;
    if (account) todayByAccount.set(account, (todayByAccount.get(account) ?? 0) + n);
  }

  const outOfTime = () => Date.now() - started > TIME_BUDGET_MS;
  const allowanceFor = (c: CampaignRow) => {
    if (!c.account_id) return 0;
    const daily = c.daily_limit ?? DEFAULT_DAILY_LIMIT;
    const sentToday = todayByCampaign.get(c.id) ?? 0;
    // By this point in the window, at most this share of the day's batch should be out.
    const dueByNow = Math.ceil(daily * windowAt);
    const dayLeft = Math.min(daily, dueByNow) - sentToday;
    const mailboxLeft = capToday(mailboxLimits, c.account_id, new Date(started)) - (todayByAccount.get(c.account_id) ?? 0);
    const minuteLeft = Math.min(c.per_minute - (recentByCampaign.get(c.id) ?? 0), accountBudget.get(c.account_id) ?? 0);
    return Math.max(0, Math.min(minuteLeft, dayLeft, mailboxLeft));
  };
  const spend = (c: CampaignRow) => {
    recentByCampaign.set(c.id, (recentByCampaign.get(c.id) ?? 0) + 1);
    todayByCampaign.set(c.id, (todayByCampaign.get(c.id) ?? 0) + 1);
    if (c.account_id) {
      accountBudget.set(c.account_id, (accountBudget.get(c.account_id) ?? 0) - 1);
      todayByAccount.set(c.account_id, (todayByAccount.get(c.account_id) ?? 0) + 1);
    }
  };

  // 2. First emails.
  for (const c of campaigns) {
    if (haltedMidPass) break;
    if (c.status === "sent" || outOfTime()) continue;
    if (c.scheduled_at && c.scheduled_at > nowIso()) continue;
    // A disconnected mailbox holds the campaign (nothing fails); it resumes once reconnected.
    if (!c.account_id || !activeAccounts.has(c.account_id)) continue;
    // No recipient rows at all (still being written, or none saved): leave it alone, never "sent".
    const { count: total } = await admin.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", c.id);
    if (!total) continue;
    if (c.status === "scheduled") {
      const startedAt = c.started_at ?? nowIso();
      await admin.from("email_campaigns").update({ status: "sending", started_at: startedAt, updated_at: nowIso() }).eq("id", c.id).eq("status", "scheduled");
      c.status = "sending";
      c.started_at = startedAt;
    }
    // A batch the AI wrote: an email nobody approved is taken off with the reason before anything
    // is read for sending, so it can never be picked up. The hand-off already refuses to release
    // one; this is the sender not taking the hand-off's word for it.
    const agentBatch = isAgentCampaign(c.created_by);
    if (agentBatch) {
      const { data: unapproved, error: unapprovedError } = await admin
        .from("campaign_recipients")
        .update({ status: "skipped", skip_reason: NOT_APPROVED })
        .eq("campaign_id", c.id)
        .eq("status", "pending")
        .is("sent_at", null)
        .is("approved_at", null)
        .select("id");
      // Couldn't tell who is approved: send nothing from this batch on this pass.
      if (unapprovedError) continue;
      out.skipped += unapproved.length;
    }
    // Too many of its emails bounced: stop before sending more. Couldn't count: send nothing this pass.
    const judgeBounces = async (): Promise<boolean | null> => {
      try {
        const reason = bouncePause({ ...(await campaignBounceCounts(admin, c.id)), acknowledged: c.bounces_acknowledged ?? 0 });
        if (!reason) return false;
        await pauseCampaign(admin, c.id, reason);
        c.status = "paused";
        out.paused += 1;
        return true;
      } catch {
        return null;
      }
    };
    let allowance = allowanceFor(c);
    if (allowance > 0) {
      const judged = await judgeBounces();
      if (judged === null) {
        // Never a silent stall: the campaign says why nothing is going out, and the next pass retries.
        await noteBounceCheck(admin, c, true);
        out.stalled += 1;
        continue;
      }
      if (judged) continue;
      await noteBounceCheck(admin, c, false);
    }
    // Its own maximum number of people: once that many first emails are out, no more go.
    if (allowance > 0 && c.max_leads) {
      const { count: firstSent, error: countError } = await admin.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", c.id).eq("status", "sent");
      if (countError) continue;
      allowance = Math.min(allowance, maxLeadsLeft(c.max_leads, firstSent ?? 0));
    }
    if (allowance > 0) {
      // Who is next. Emails waiting on another campaign (they carry a note) are read apart from the
      // rest, a few each pass and a different few each time, so a long wait never takes the places
      // of emails that can go. They are asked about first: one that is free now goes in its turn.
      const queuedRows = () => {
        const q = admin.from("campaign_recipients").select(PENDING_SELECT).eq("campaign_id", c.id).eq("status", "pending").is("sent_at", null);
        return agentBatch ? q.not("approved_at", "is", null) : q;
      };
      const { count: waitingCount } = await admin.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", c.id).eq("status", "pending").is("sent_at", null).not("error", "is", null);
      const waitingFrom = waitingCount && waitingCount > HELD_RECHECK ? (Math.floor(started / MINUTE_MS) * HELD_RECHECK) % waitingCount : 0;
      const [waiting, fresh] = await Promise.all([
        waitingCount ? queuedRows().not("error", "is", null).order("created_at", { ascending: true }).order("id", { ascending: true }).range(waitingFrom, waitingFrom + HELD_RECHECK - 1) : Promise.resolve({ data: [] as PendingRow[] }),
        queuedRows().is("error", null).order("created_at", { ascending: true }).limit(allowance),
      ]);
      const pending = [...((waiting.data ?? []) as PendingRow[]), ...((fresh.data ?? []) as PendingRow[])];
      let sentThisPass = 0;
      const attachments = toAttachments(c.attachments);
      // Everyone on this list, read once when there is someone to send to: who an email could be mixed up with.
      let peers: CampaignPeer[] | null = null;
      for (const r of pending) {
        if (outOfTime() || sentThisPass >= allowance) break;
        // Paused or cancelled from the CRM while this call was running: stop here.
        const { data: live } = await admin.from("email_campaigns").select("status").eq("id", c.id).maybeSingle();
        if (live?.status !== "sending") break;
        const skip = async (reason: string) => {
          await admin.from("campaign_recipients").update({ status: "skipped", skip_reason: reason.slice(0, 500), error: null }).eq("id", r.id).eq("status", "pending");
          out.skipped += 1;
        };
        // Asked again per email, behind the bulk step above: approval is never assumed.
        const unapproved = approvalBlock(c.created_by, r.approved_at);
        if (unapproved) {
          await skip(unapproved);
          continue;
        }
        const optedOut = await blocked(admin, r.email, r.lead_id, r.created_at, c.id, true);
        if (optedOut === undefined) continue;
        // Defence in depth behind the check at save: an address that can now only bounce (dead
        // domain, provider typo) is skipped with the reason. A DNS timeout reads as fine, never a skip.
        const why = optedOut ?? (await undeliverableReason(r.email).catch(() => null));
        const values = toMerge(r.merge);
        const subject = renderMerge(r.subject_override ?? c.subject, values).replace(/[\r\n]+/g, " ").trim();
        const body = renderMerge(r.body_override ?? c.body_text, values).trim();
        // A "[First name]" or "Here's the draft:" left in the words: skipped with the reason, never sent.
        const leaked = why ? null : leakedInstruction(subject, body);
        if (why || leaked) {
          await skip(why ?? `Not sent: ${leaked}`);
          continue;
        }
        // One email at a time: nothing else waiting for this address in another campaign or the
        // Inbox. Couldn't check: leave them for the next pass.
        let conflict: QueueVerdict | null;
        try {
          conflict = await queueVerdictFor(admin, r.email, { recipientId: r.id, campaignId: c.id, campaignStartedAt: c.started_at, campaignCreatedAt: c.created_at, createdAt: r.created_at });
        } catch {
          continue;
        }
        if (conflict?.hold) {
          // The email in the way is itself stuck (its campaign is paused, or at its maximum). Leaving
          // this one out for good could mean the address gets neither: it stays queued, with why.
          const note = queueHoldNote(conflict.reason);
          if (r.error !== note) await admin.from("campaign_recipients").update({ error: note }).eq("id", r.id).eq("status", "pending").is("sent_at", null);
          out.held += 1;
          continue;
        }
        if (conflict) {
          await skip(queueSkipReason(conflict.reason));
          continue;
        }
        // Nothing in the way any more: the waiting note comes off (a failed write only leaves a stale note).
        if (r.error) await admin.from("campaign_recipients").update({ error: null }).eq("id", r.id).eq("status", "pending").is("sent_at", null);
        // The right person: it doesn't name another company or greet another person on this list.
        if (peers === null) {
          try {
            peers = await campaignPeers(admin, c.id);
          } catch {
            break;
          }
        }
        const mixUp = recipientMixUp(subject, body, factsFromMerge(r.merge), peers.filter((p) => p.id !== r.id), `${c.subject}\n${c.body_text}`);
        if (mixUp) {
          await skip(`Not sent: ${mixUp}. Check the email and send it to them yourself if it is right.`);
          continue;
        }
        if (!(await claimFirst(admin, r.id, nowIso()))) continue;
        spend(c);
        sentThisPass += 1;
        const result = await sendEmail({
          accountId: c.account_id,
          to: r.email,
          subject,
          body,
          leadId: r.lead_id,
          cold: true,
          attachments,
          campaignId: c.id,
          includeSignature: c.include_signature !== false,
          sentBy: SENT_BY,
          unsubscribeBaseUrl: baseUrl,
        }).catch((err: unknown): SendResult => ({ ok: false, error: err instanceof Error ? err.message : "Send failed" }));
        if (result.ok) {
          // A warning (sent, copy not saved) is still sent: never send it again.
          await admin.from("campaign_recipients").update({ status: "sent", sent_at: nowIso(), error: result.warning ?? null }).eq("id", r.id);
          out.sent += 1;
        } else if (result.code === "halted") {
          await admin.from("campaign_recipients").update({ sent_at: null, error: null }).eq("id", r.id).eq("status", "pending");
          haltedMidPass = result.error;
          break;
        } else if (result.code === "content") {
          // The same words check as above, made again by sendEmail: skipped with the reason.
          await admin.from("campaign_recipients").update({ status: "skipped", sent_at: null, skip_reason: result.error.slice(0, 500) }).eq("id", r.id);
          out.skipped += 1;
        } else if (pausesCampaign(result)) {
          // Not their fault: put them back in line untouched and stop the campaign with the reason.
          await admin.from("campaign_recipients").update({ sent_at: null, error: null }).eq("id", r.id).eq("status", "pending");
          await pauseCampaign(admin, c.id, result.error);
          out.paused += 1;
          break;
        } else if (result.code === "opted_out") {
          // Opted out between the check above and the send: skipped, never failed or retried.
          await admin.from("campaign_recipients").update({ status: "skipped", sent_at: null, skip_reason: result.error.slice(0, 500) }).eq("id", r.id);
          out.skipped += 1;
        } else {
          await admin.from("campaign_recipients").update({ status: "failed", sent_at: null, error: result.error.slice(0, 500) }).eq("id", r.id);
          out.failed += 1;
          if (isHardBounce(result.error)) {
            await suppress(admin, r.email, "bounce");
            // A dead address just now: stop here if that takes the campaign over the bounce limit.
            if ((await judgeBounces()) !== false) break;
          }
        }
        await sleep(gapFor(c.per_minute));
      }
    }
    // It has emailed its maximum number of people: the emails still queued are marked held back,
    // with the reason, and the campaign finishes below. Left queued they would keep it "sending"
    // for good and hold up every other campaign's email to the same addresses. A halt, a pause or a
    // changed maximum since this pass read the campaign leaves everything as it is.
    if (c.status === "sending" && c.max_leads && !haltedMidPass) {
      const rows = () => admin.from("campaign_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", c.id);
      const [sentRows, queuedRows, sendingRows, live] = await Promise.all([
        rows().eq("status", "sent"),
        rows().eq("status", "pending").is("sent_at", null),
        rows().eq("status", "pending").not("sent_at", "is", null),
        admin.from("email_campaigns").select("*").eq("id", c.id).maybeSingle(),
      ]);
      const liveRow = live.data as unknown as CampaignRow | null;
      const counted = !sentRows.error && !queuedRows.error && !sendingRows.error && liveRow?.status === "sending" && liveRow.max_leads === c.max_leads;
      if (counted && finishedAtCap({ maxLeads: c.max_leads, firstEmailsSent: sentRows.count ?? 0, queued: queuedRows.count ?? 0, sending: sendingRows.count ?? 0 })) {
        const { data: heldBack } = await admin
          .from("campaign_recipients")
          .update({ status: "skipped", skip_reason: heldBackReason(c.max_leads), error: null })
          .eq("campaign_id", c.id)
          .eq("status", "pending")
          .is("sent_at", null)
          .select("id");
        out.heldBack += heldBack?.length ?? 0;
      }
    }
    const { count } = await admin
      .from("campaign_recipients")
      .select("id", { count: "exact", head: true })
      .eq("campaign_id", c.id)
      .eq("status", "pending");
    if (count === 0 && c.status === "sending") {
      await admin.from("email_campaigns").update({ status: "sent", finished_at: nowIso(), updated_at: nowIso() }).eq("id", c.id).eq("status", "sending");
      c.status = "sent";
      out.finished += 1;
    }
  }

  // 3. Automatic follow-ups, to people who haven't replied, each step after its wait. Step k goes
  // to recipients at step k (first email plus k - 1 follow-ups sent), counting from their last email.
  for (const c of campaigns) {
    if (outOfTime() || haltedMidPass) break;
    const steps = followUpSteps(c);
    if (!steps.length) continue;
    if (c.status !== "sending" && c.status !== "sent") continue;
    if (!c.account_id || !activeAccounts.has(c.account_id)) continue;
    const done = steps.length + 1;
    let stop = false;
    for (const [i, fu] of steps.entries()) {
      if (stop || outOfTime() || haltedMidPass) break;
      const k = i + 1;
      const allowance = allowanceFor(c);
      if (allowance === 0) break;
      const dueBefore = new Date(Date.now() - fu.days * DAY_MS).toISOString();
      let q = admin
        .from("campaign_recipients")
        .select("id, email, lead_id, merge, subject_override, sent_at, follow_up_sent_at")
        .eq("campaign_id", c.id)
        .eq("status", "sent")
        .eq("step", k)
        .is("replied_at", null);
      q = k === 1 ? q.is("follow_up_sent_at", null).lte("sent_at", dueBefore).order("sent_at", { ascending: true }) : q.lte("follow_up_sent_at", dueBefore).order("follow_up_sent_at", { ascending: true });
      const { data: due } = await q.limit(allowance);
      for (const r of due ?? []) {
        if (outOfTime()) break;
        const { data: live } = await admin.from("email_campaigns").select("status, follow_up_after_days").eq("id", c.id).maybeSingle();
        if (!live || (live.status !== "sending" && live.status !== "sent") || !live.follow_up_after_days) {
          stop = true;
          break;
        }
        const previous = k === 1 ? null : r.follow_up_sent_at;
        const why = await blocked(admin, r.email, r.lead_id, previous ?? r.sent_at, c.id);
        if (why === undefined) continue;
        // Anything else they wrote, or anything we sent them since (a reply by hand, the CRM's own
        // follow-up), makes this automatic nudge wrong. Record why and end their sequence.
        const after = previous ?? r.sent_at ?? nowIso();
        const [fromThem, toThem] = await Promise.all([
          admin.from("email_messages").select("id").eq("from_address", r.email).eq("direction", "in").gt("created_at", after).limit(1),
          admin.from("email_messages").select("id, campaign_id").eq("to_address", r.email).eq("direction", "out").gt("created_at", after).limit(5),
        ]);
        const touched = Boolean(fromThem.data?.length) || (toThem.data ?? []).some((m) => m.campaign_id !== c.id);
        if (why || touched) {
          await admin
            .from("campaign_recipients")
            .update({ step: done, skip_reason: `Follow-up skipped: ${why ?? "there was other email with them since"}` })
            .eq("id", r.id)
            .eq("step", k);
          out.skipped += 1;
          continue;
        }
        const values = toMerge(r.merge);
        const firstSubject = renderMerge(r.subject_override ?? c.subject, values);
        const subject = fu.subject.trim() ? renderMerge(fu.subject, values) : replySubject(firstSubject);
        const fuBody = renderMerge(fu.body, values).trim();
        // Text left in the follow-up's words is in the campaign's own follow-up, so it would be the
        // same for everyone: nobody's sequence ends over it. Nothing is claimed or sent; a sending
        // campaign pauses with the reason, and a finished one notes it on the recipient until the
        // follow-up is fixed.
        const leaked = leakedInstruction(subject, fuBody);
        if (leaked) {
          const note = `Follow-up ${k} not sent: ${leaked}. Fix the follow-up's wording, then resume.`.slice(0, 500);
          if (c.status === "sending") {
            await pauseCampaign(admin, c.id, note);
            out.paused += 1;
          } else {
            await admin.from("campaign_recipients").update({ error: note }).eq("id", r.id).eq("step", k);
          }
          out.skipped += 1;
          stop = true;
          break;
        }
        if (!(await claimFollowUp(admin, r.id, k, previous, nowIso()))) continue;
        spend(c);
        const { data: original } = await admin
          .from("email_messages")
          .select("id")
          .eq("campaign_id", c.id)
          .eq("to_address", r.email)
          .eq("direction", "out")
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();
        const result = await sendEmail({
          accountId: c.account_id,
          to: r.email,
          subject: subject.replace(/[\r\n]+/g, " ").trim(),
          body: fuBody,
          leadId: r.lead_id,
          replyToMessageId: original?.id ?? null,
          campaignId: c.id,
          includeSignature: c.include_signature !== false,
          sentBy: SENT_BY,
          unsubscribeBaseUrl: baseUrl,
        }).catch((err: unknown): SendResult => ({ ok: false, error: err instanceof Error ? err.message : "Send failed" }));
        // Undo the claim: back to step k with the stamp it had, so this step is sent later.
        const unclaim = () => admin.from("campaign_recipients").update({ follow_up_sent_at: previous, step: k }).eq("id", r.id);
        if (result.ok) {
          out.followUps += 1;
          // The note left while the follow-up's wording needed fixing no longer applies.
          await admin.from("campaign_recipients").update({ error: null }).eq("id", r.id).like("error", "Follow-up % not sent:%");
        } else if (result.code === "halted") {
          await unclaim();
          haltedMidPass = result.error;
          break;
        } else if (result.code === "opted_out") {
          await admin.from("campaign_recipients").update({ step: done, skip_reason: `Follow-up skipped: ${result.error}`.slice(0, 500) }).eq("id", r.id);
          out.skipped += 1;
        } else if (pausesCampaign(result)) {
          // Nothing went out: undo the claim so this follow-up is sent once the mailbox can send again.
          await unclaim();
          if (c.status === "sending") await pauseCampaign(admin, c.id, result.error);
          out.paused += 1;
          stop = true;
          break;
        } else {
          // Not retried, and their sequence ends here; the campaign page shows the failed follow-up.
          await admin
            .from("campaign_recipients")
            .update({ follow_up_sent_at: previous, step: done, error: `Follow-up ${k} failed: ${result.error}`.slice(0, 500) })
            .eq("id", r.id);
          out.failed += 1;
        }
        await sleep(gapFor(c.per_minute));
      }
    }
  }

  if (haltedMidPass) return NextResponse.json({ ...out, halted: true, error: haltedMidPass }, { status: 423 });
  return NextResponse.json(out);
}
