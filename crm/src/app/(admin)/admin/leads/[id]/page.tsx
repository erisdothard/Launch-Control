import { notFound } from "next/navigation";
import { getLeadById } from "@/lib/store/leads";
import { getDealsForLead } from "@/lib/store/deals";
import { getActivityLog } from "@/lib/store/activity";
import LeadDetailClient from "./LeadDetailClient";
import MessagesPanel from "./MessagesPanel";
import { getEmailAccounts, getThread } from "@/lib/store/messages";
import { getUpcomingEventsForLead } from "@/lib/store/calendar";
import { teamTodayISO } from "@/lib/leads/followUp";
import { getPendingDrafts } from "@/lib/store/drafts";
import { getLeadTexting, type LeadTexting } from "@/lib/store/sms";
import { smsServerNotReady } from "@/lib/sms/twilio";
import TextsPanel from "./TextsPanel";
import ProposalPanel from "./ProposalPanel";
import { getLeadProposal } from "@/lib/proposals/server";

/** Why the text box can't send, in words; null when it may try (the server checks every gate again). */
function textBlocked(t: LeadTexting): string | null {
  const server = smsServerNotReady();
  if (server) return server;
  if (!t.endpoint) return "This lead didn't come in through a dealer's intake address, so there's no number to text from.";
  if (!t.endpoint.enabled || !t.endpoint.fromNumber) return "Texting is off for this dealer. Turn it on in Settings > Lead intake.";
  if (!t.phone) return "The lead has no US phone number a text can go to.";
  if (t.optedOut) return "They opted out of texts. Only they can turn texts back on, by texting START.";
  if (!t.consent) return "No text consent on file for this number. Texts need the person's agreement first.";
  return null;
}

/** The lead's texts, or null when texting isn't set up for it. A read failure hides the panel, never the page. */
async function textingFor(leadId: string, phone: string): Promise<LeadTexting | null> {
  try {
    return await getLeadTexting(leadId, phone);
  } catch (err) {
    console.error("[sms] lead texts not read", leadId, err instanceof Error ? err.message : err);
    return null;
  }
}

export default async function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const lead = await getLeadById(id);
  if (!lead) notFound();

  const [allActivity, messages, accounts, meetings, drafts, deals, texting, proposal] = await Promise.all([
    getActivityLog(200),
    getThread(id),
    getEmailAccounts(),
    getUpcomingEventsForLead(id),
    getPendingDrafts(),
    getDealsForLead(id),
    textingFor(id, lead.phone),
    getLeadProposal(id),
  ]);
  const draft = drafts.find((d) => d.leadId === id);
  const leadActivity = allActivity.filter((a) => a.entityType === "lead" && a.entityId === id);
  // The deal the hero shows: the newest one still alive, else the newest at all (a won/lost record).
  const deal = deals.find((d) => d.stage !== "lost") ?? deals[0] ?? null;
  const lastIn = [...messages].reverse().find((m) => m.direction === "in");

  return (
    <LeadDetailClient
      lead={lead}
      deal={deal}
      draft={draft ? { id: draft.id, kind: draft.kind, followUpNumber: draft.followUpNumber, body: draft.body } : null}
      lastFromThem={lastIn ? { body: lastIn.bodyText, at: lastIn.createdAt } : null}
      activity={leadActivity}
      meetings={meetings}
      today={teamTodayISO()}
      proposal={<ProposalPanel leadId={lead.id} website={lead.prospect?.website ?? ""} proposal={proposal} />}
      messages={
        <>
        <MessagesPanel
          leadId={lead.id}
          leadEmail={lead.email}
          contactName={lead.prospect?.contactName ?? null}
          suggestedOpener={lead.prospect?.outreachHook ?? null}
          messages={messages}
          accounts={accounts}
        />
        {texting && <TextsPanel leadId={lead.id} texting={texting} blocked={textBlocked(texting)} />}
        </>
      }
    />
  );
}
