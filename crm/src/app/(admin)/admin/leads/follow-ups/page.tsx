import AdminHeader from "@/components/admin/AdminHeader";
import { getLeadsPage } from "@/lib/store/leads";
import { parseHas } from "@/lib/leads/contactFilter";
import { teamTodayISO } from "@/lib/leads/followUp";
import { parseTemperature } from "@/lib/leads/temperature";
import { byFollowUpDate, dueBucket, parseDue } from "@/lib/leads/dueFilter";
import { getFollowUpSubjects, getWaitingFollowUps } from "@/lib/store/writtenFollowUps";
import FollowUpWriter, { type FollowUpRow } from "./FollowUpWriter";

interface FollowUpsPageProps {
  searchParams: Promise<{ search?: string; has?: string; due?: string; temp?: string }>;
}

// The Leads page's follow-up list, one email per lead, written in turn and sent together (Max, Dec 6).
// Same leads and filters as Leads > Follow-ups.
export default async function FollowUpsPage({ searchParams }: FollowUpsPageProps) {
  const params = await searchParams;
  const today = teamTodayISO();
  const { leads: inView } = await getLeadsPage(
    today,
    { search: params.search || undefined, has: parseHas(params.has), temperature: parseTemperature(params.temp) ?? undefined },
    () => "follow-up"
  );
  const due = parseDue(params.due);
  const leads = byFollowUpDate(due ? inView.filter((lead) => dueBucket(lead.followUpOn, today) === due) : inView);
  const ids = leads.map((l) => l.id);
  const [waiting, subjects] = await Promise.all([getWaitingFollowUps(ids), getFollowUpSubjects(ids)]);

  const rows: FollowUpRow[] = leads.map((lead) => {
    const draft = waiting[lead.id];
    return {
      leadId: lead.id,
      name: lead.prospect?.contactName?.trim() || lead.businessName,
      business: lead.prospect?.contactName?.trim() ? lead.businessName : "",
      email: lead.email,
      followUpOn: lead.followUpOn,
      lastContactedAt: lead.lastContactedAt,
      nextAction: lead.nextAction,
      draftId: draft?.draftId ?? null,
      subject: draft?.subject ?? subjects[lead.id] ?? "",
      body: draft?.body ?? "",
      error: draft?.error ?? null,
      queuedAt: draft?.queuedAt ?? null,
    };
  });

  const back = new URLSearchParams({ view: "follow-up" });
  for (const key of ["search", "has", "due", "temp"] as const) if (params[key]) back.set(key, params[key]!);

  return (
    <>
      <AdminHeader title="Write follow-ups" />
      <FollowUpWriter rows={rows} today={today} backHref={`/admin/leads?${back.toString()}`} />
    </>
  );
}
