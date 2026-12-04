import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/types";
import { isDemoMode } from "@/lib/demo/mode";

// Opted out means opted out, on every route that sends: a single email, a reply, a drafted
// follow-up, the automatic follow-up sender, a campaign's first email and its follow-up. sendEmail
// calls this before anything reaches a mail provider, so no caller can forget it.
// The answer comes from the database, send_block_reason() (migration 20261203000001): an address is
// blocked when it unsubscribed or bounced, when a lead with it (or the lead the email is on) asked
// not to be contacted, or when the suppression list says do not contact. A cold email (a campaign's
// first email) is also blocked by existing relationships, contacted-before entries and a company
// we're already in a conversation with, and by mail already exchanged with the address or its
// company domain in the connected mailbox (migration 20261205000010). With a campaign, the campaign's
// own leave-out list (campaign_suppressions) applies too.

type Admin = SupabaseClient<Database>;

export interface OptOutBlock {
  email: string;
  /** A sentence for the person, from the database: "Unsubscribed", "Bounced before", ... */
  reason: string;
  /** do_not_contact, existing_relationship, contacted_before or campaign_exclusion. */
  category: string;
}

export interface OptOutOptions {
  /** A first email to someone we haven't written to: relationships and the pipeline block it too. */
  cold?: boolean;
  /** The campaign the email belongs to: its own leave-out list applies, and its own emails don't count as earlier contact. */
  campaignId?: string | null;
}

/** PostgREST's "no function with these arguments": the gate is still the one from before 20261205000010. */
function olderGate(error: { code?: string; message?: string }): boolean {
  return error.code === "PGRST202" || /could not find the function/i.test(error.message ?? "");
}

/**
 * The first recipient who must not be emailed, with why; null when everyone may be. Throws when
 * it can't tell (the database didn't answer), so callers refuse to send rather than guess.
 */
export async function findOptOut(
  admin: Admin,
  recipients: string[],
  leadId: string | null,
  options: OptOutOptions = {}
): Promise<OptOutBlock | null> {
  const emails = [...new Set(recipients.map((r) => r.trim().toLowerCase()).filter(Boolean))];
  const args = { p_emails: emails, ...(leadId ? { p_lead_id: leadId } : {}), p_cold: options.cold === true };
  // p_campaign_id arrived with migration 20261205000010 and is not in the generated types yet.
  const withCampaign = { ...args, p_campaign_id: options.campaignId } as unknown as typeof args;
  let { data, error } = await admin.rpc("send_block_reason", options.campaignId ? withCampaign : args);
  // A gate without the campaign argument (code ahead of the migration, or the demo schema's own
  // copy): ask it without, which still enforces everything it did.
  if (error && options.campaignId && olderGate(error)) ({ data, error } = await admin.rpc("send_block_reason", args));
  // The demo schema got its own send_block_reason() in migration 20261205000030. A demo database
  // that hasn't had it applied yet answers "no such function"; only then, and only in the demo,
  // the older checks stand in. The live CRM never falls back: can't ask, don't send.
  if (error && isDemoMode() && isMissingFunction(error)) return demoOptOut(admin, emails, leadId, options.campaignId ?? null);
  if (error) throw error;
  const hit = data?.[0];
  if (!hit) return null;
  return { email: hit.email ?? emails[0] ?? "", reason: hit.reason, category: hit.category };
}

/** PostgREST's "not in the schema cache" (PGRST202) or Postgres' undefined_function (42883). */
function isMissingFunction(error: { code?: string | null }): boolean {
  return error.code === "PGRST202" || error.code === "42883";
}

/** LIKE treats _ and % as wildcards; addresses are matched literally (case-insensitive). */
function literal(email: string): string {
  return email.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** The checks from before the suppression list: unsubscribed, bounced, asked not to be contacted. */
async function demoOptOut(admin: Admin, emails: string[], leadId: string | null, campaignId: string | null): Promise<OptOutBlock | null> {
  const dnc = (email: string): OptOutBlock => ({ email, reason: "Asked not to be contacted", category: "do_not_contact" });
  if (leadId) {
    const { data, error } = await admin.from("leads").select("email, do_not_contact").eq("id", leadId).maybeSingle();
    if (error) throw error;
    if (data?.do_not_contact) return dnc(emails[0] ?? data.email);
  }
  if (emails.length === 0) return null;

  const { data: suppressed, error: suppressError } = await admin.from("email_suppressions").select("email, reason").in("email", emails);
  if (suppressError) throw suppressError;
  const hit = suppressed?.[0];
  if (hit) return { email: hit.email, reason: hit.reason === "bounce" ? "Bounced before" : "Unsubscribed", category: "do_not_contact" };

  const anyOf = emails.map((e) => `email.ilike.${JSON.stringify(literal(e))}`).join(",");
  const { data: leads, error: dncError } = await admin.from("leads").select("email").eq("do_not_contact", true).or(anyOf).limit(1);
  if (dncError) throw dncError;
  if (leads?.[0]) return dnc(leads[0].email.toLowerCase());

  // The campaign's own leave-out list: addresses and domains (the live gate also matches companies).
  if (campaignId) {
    const { data: left, error: leftError } = await (admin as unknown as SupabaseClient).from("campaign_suppressions").select("kind, value, label").eq("campaign_id", campaignId);
    // A demo database from before the table existed simply has no list.
    for (const entry of leftError ? [] : ((left ?? []) as { kind: string; value: string; label: string }[])) {
      const hit = emails.find((e) => (entry.kind === "email" ? e === entry.value : entry.kind === "domain" ? e.endsWith(`@${entry.value}`) || e.endsWith(`.${entry.value}`) : false));
      if (hit) return { email: hit, reason: `On this campaign's leave-out list (${entry.label || entry.value})`, category: "campaign_exclusion" };
    }
  }
  return null;
}

/** "Not sent to dana@x.com: Unsubscribed." and what that means. The reason is the database's. */
export function optOutMessage(block: OptOutBlock): string {
  const why = block.reason.replace(/[.\s]+$/, "");
  const next =
    block.category === "do_not_contact"
      ? "The CRM won't email them."
      : block.category === "campaign_exclusion"
        ? "This campaign won't email them."
        : "A first email can't go to them; write to them yourself if it makes sense.";
  return `Not sent to ${block.email}: ${why}. ${next}`;
}
