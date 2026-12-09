import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { findLeadByPhone } from "@/lib/store/leads";
import { logActivity } from "@/lib/store/activity";
import { displayPhone, helpReply, isHelp, isStart, optOutConfirmation, optOutWord, toE164 } from "@/lib/sms/core";
import { field } from "@/lib/sms/signature";
import { endpointForNumber, everRevoked, hasLiveConsent, recordConsent, revokeConsent, sendSms, type SmsEndpoint } from "@/lib/sms/send";
import { EMPTY_TWIML, verifyTwilioWebhook } from "@/lib/sms/webhook";

// A text to a dealer's Twilio number (the number's "A message comes in" webhook, or its Messaging
// Service's). X-Twilio-Signature is checked before anything else. Then:
//   * the text is stored on the lead with that phone number (sms_messages), or with no lead when
//     nobody on file has it; a Twilio retry of the same MessageSid is stored once (and only its
//     opt-out, if it was one, is handled again);
//   * an opt-out word (stop, quit, end, revoke, opt out, cancel, unsubscribe; whole message, any
//     case) revokes the number's consent for that dealer at once and sends exactly one confirmation;
//   * HELP gets the dealer's name and how to reach them;
//   * START/UNSTOP after an opt-out restores consent (the person asked);
//   * anything else from someone with no consent on file and no past opt-out is recorded as
//     "texted first": they started the conversation, so a person may answer them.
// The answer is always empty TwiML: replies go out through sendSms, so they are recorded and gated.

export const maxDuration = 60;

type Db = SupabaseClient;

async function save(db: Db, row: Record<string, unknown>): Promise<"saved" | "duplicate"> {
  const { error } = await db.from("sms_messages").insert(row);
  if (error?.code === "23505") return "duplicate";
  if (error) throw error;
  return "saved";
}

/** The dealer's intake points that text from the same number (an opt-out covers all of them). */
async function sameNumberEndpoints(db: Db, endpoint: SmsEndpoint): Promise<string[]> {
  if (!endpoint.fromNumber) return [endpoint.id];
  const { data, error } = await db.from("lead_intake_endpoints").select("id").eq("sms_from_number", endpoint.fromNumber);
  if (error) throw error;
  return [...new Set([endpoint.id, ...((data ?? []) as { id: string }[]).map((r) => r.id)])];
}

/** The last text this dealer sent the number was already an opt-out confirmation: don't send another. */
async function alreadyConfirmed(db: Db, endpointId: string, phone: string): Promise<boolean> {
  const { data, error } = await db.from("sms_messages").select("kind").eq("direction", "out").eq("endpoint_id", endpointId).eq("to_number", phone).neq("status", "failed").order("created_at", { ascending: false }).limit(1);
  if (error) throw error;
  return (data as { kind: string }[] | null)?.[0]?.kind === "confirmation";
}

/** How a person reaches the dealer, for the HELP reply: the sending email address, else this number. */
async function contactLine(db: Db, endpoint: SmsEndpoint): Promise<string> {
  const { data } = await db.from("lead_intake_endpoints").select("send_account_id").eq("id", endpoint.id).maybeSingle();
  const accountId = (data as { send_account_id: string | null } | null)?.send_account_id;
  if (accountId) {
    const { data: account } = await db.from("email_accounts").select("address").eq("id", accountId).maybeSingle();
    const address = (account as { address: string } | null)?.address;
    if (address) return `${address} or ${displayPhone(endpoint.fromNumber ?? "")}`;
  }
  return endpoint.fromNumber ? displayPhone(endpoint.fromNumber) : "";
}

const twiml = () => new NextResponse(EMPTY_TWIML, { status: 200, headers: { "Content-Type": "text/xml; charset=utf-8" } });

export async function POST(request: NextRequest) {
  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "not configured" }, { status: 503 });
  const db = admin as unknown as Db;
  const verified = await verifyTwilioWebhook(request, admin);
  if (!verified.ok) return NextResponse.json({ error: verified.error }, { status: verified.status });

  const p = verified.params;
  const sid = field(p, "MessageSid") || field(p, "SmsSid");
  const fromRaw = field(p, "From");
  const to = field(p, "To");
  const body = field(p, "Body").slice(0, 2000);
  const from = toE164(fromRaw);

  try {
    const endpoint = await endpointForNumber(db, to, field(p, "MessagingServiceSid"));
    const lead = from ? await findLeadByPhone(from, admin) : null;
    const saved = await save(db, {
      lead_id: lead?.id ?? null,
      endpoint_id: endpoint?.id ?? null,
      direction: "in",
      kind: "inbound",
      from_number: (from ?? fromRaw).slice(0, 40),
      to_number: to.slice(0, 40),
      body,
      provider_sid: sid ? sid.slice(0, 64) : null,
      status: "received",
    });
    // A Twilio retry of a text stored before: an opt-out is handled again (revoking is idempotent and
    // the confirmation is sent once), nothing else is repeated.
    const retry = saved === "duplicate";
    if (lead && !retry) await logActivity({ entityType: "lead", entityId: lead.id, entityLabel: lead.businessName, action: "updated", detail: "text received" }, admin);
    if (!from || !endpoint) return twiml();

    const reply = (kind: "confirmation" | "help", text: string) =>
      sendSms(admin, { endpointId: endpoint.id, leadId: lead?.id ?? null, to: from, body: text, kind, sentBy: "sms-webhook" });
    const dealer = endpoint.dealerName || "This dealer";

    const word = optOutWord(body);
    if (word) {
      // Revoked first, at the database, whatever happens to the confirmation.
      await revokeConsent(db, from, await sameNumberEndpoints(db, endpoint), word);
      if (lead && !retry) await logActivity({ entityType: "lead", entityId: lead.id, entityLabel: lead.businessName, action: "updated", detail: `opted out of texts ("${word}")` }, admin);
      if (!(await alreadyConfirmed(db, endpoint.id, from))) {
        const sent = await reply("confirmation", optOutConfirmation(dealer));
        // 21610: Twilio's own opt-out handling already answered and blocks the number; that was the one.
        if (!sent.ok && sent.code !== "unsubscribed") console.error("[sms] opt-out confirmation not sent", endpoint.id, sent.reason);
      }
      return twiml();
    }
    if (retry) return twiml();
    if (isHelp(body)) {
      const sent = await reply("help", helpReply(dealer, await contactLine(db, endpoint)));
      if (!sent.ok) console.error("[sms] help reply not sent", endpoint.id, sent.reason);
      return twiml();
    }
    if (isStart(body)) {
      await recordConsent(db, { phone: from, endpointId: endpoint.id, leadId: lead?.id ?? null, source: "texted_first", wording: `Texted "${body.trim().slice(0, 40)}" to ${displayPhone(endpoint.fromNumber ?? to)} to receive texts again.` });
      return twiml();
    }
    if (!(await hasLiveConsent(db, from, endpoint.id)) && !(await everRevoked(db, from, endpoint.id))) {
      await recordConsent(db, { phone: from, endpointId: endpoint.id, leadId: lead?.id ?? null, source: "texted_first", wording: `Texted ${displayPhone(endpoint.fromNumber ?? to)} first: "${body.trim().slice(0, 200)}"` });
    }
    return twiml();
  } catch (err) {
    console.error("[sms] inbound not handled", sid, err instanceof Error ? err.message : err);
    // 500: Twilio retries, and the MessageSid keeps the retry from being stored twice.
    return NextResponse.json({ error: "not handled" }, { status: 500 });
  }
}
