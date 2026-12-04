// A reply that points us to someone else becomes a lead for that person, linked to the lead who
// referred them (Max's Nov 25 list, section 8). The database function create_referral_lead
// (migration 20261205000013) does the work; this finds the person in the reply first, with plain
// text rules, when a person (not the worker) picked the label.
import type { SupabaseClient } from "@supabase/supabase-js";
import { getStoreClient, type StoreClient } from "./db";
import { referralFromReply } from "@/lib/replies/referral";

/**
 * After a reply was labelled "referral" by a person: add the one person it names by address as a
 * lead. Returns what happened in a few words, or null when the reply names nobody we can be sure
 * of (the label's own task, "Get in touch with the person they named", is then what there is).
 * Never throws: the label has already been saved and must stand.
 */
export async function addReferralFromReply(messageId: string, client?: StoreClient): Promise<string | null> {
  try {
    const supabase = await getStoreClient(client);
    const { data: m, error } = await supabase.from("email_messages").select("body_text, from_address, to_address, lead_id").eq("id", messageId).maybeSingle();
    if (error || !m || !m.lead_id) return null;
    const { data: accounts } = await supabase.from("email_accounts").select("address, mailbox");
    const ours = [...(accounts ?? []).flatMap((a) => [a.address, a.mailbox ?? ""]), ...m.to_address.split(/[,;]/)];
    const referral = referralFromReply(m.body_text, m.from_address, ours);
    if (!referral) return null;
    const { data, error: rpcError } = await (supabase as unknown as SupabaseClient).rpc("create_referral_lead", {
      p_message_id: messageId,
      p_name: referral.name,
      p_email: referral.email,
      p_title: "",
    });
    if (rpcError) return null;
    return typeof data === "string" ? data : null;
  } catch {
    return null;
  }
}
