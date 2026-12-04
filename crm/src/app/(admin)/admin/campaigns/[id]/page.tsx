import Link from "next/link";
import { notFound } from "next/navigation";
import AdminHeader from "@/components/admin/AdminHeader";
import CampaignControls, { AutoRefresh } from "@/components/compose/CampaignControls";
import RecipientTable from "@/components/compose/RecipientTable";
import ReminderChange from "@/components/compose/ReminderChange";
import ReviewList from "@/components/compose/ReviewList";
import { getLayoutPrefs } from "@/lib/layout/server";
import { isCollapsed, panelWidth } from "@/lib/layout/prefs";
import CampaignSettings, { type CampaignSettingsValue } from "@/components/compose/CampaignSettings";
import { campaignActivity, followUpCount, pauseReasonWords } from "@/lib/campaigns/review";
import CampaignLeaveOut from "@/components/compose/CampaignLeaveOut";
import { expectedSendTimes, expectedWords } from "@/lib/campaigns/schedule";
import { BOUNCE_CHECK_FAILED, isAgentCampaign, isHeldBack } from "@/lib/campaigns/sendChecks";
import { isQueueHoldNote } from "@/lib/campaigns/queueConflict";
import { capToday, getMailboxLimits, getSendSettings, DEFAULT_SEND_SETTINGS } from "@/lib/store/sendSettings";
import { campaignPeers, factsFromMerge, getResearch } from "@/lib/store/sendGuards";
import { recipientMixUp, reviewFlags } from "@/lib/email/recipientCheck";
import { renderRecipient } from "@/lib/email/merge";
import { hourWords } from "@/lib/email/sendWindow";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { DEMO_ACCOUNTS, DEMO_CAMPAIGNS } from "@/components/compose/demo";
import { CAMPAIGN_STATUS_LABEL } from "@/components/compose/types";
import { campaignTone, StatusPill } from "@/components/compose/ui";
import { formatTeamTime, sendDays, TEAM_TZ } from "@/lib/email/merge";
import { getCampaign, getCampaignExtras, getCampaignSuppressions, getSendingAccounts, sentToday, type CampaignDetail, type CampaignExtras } from "@/lib/store/campaigns";
import { signatureText } from "@/lib/email/signature";

interface CampaignPageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ demo?: string }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORDS = ["Nobody", "One person", "Two people", "Three people", "Four people", "Five people", "Six people", "Seven people", "Eight people", "Nine people", "Ten people"];
const people = (n: number) => WORDS[n] ?? `${n} people`;

function lede(c: CampaignDetail): string {
  const n = c.counts;
  const audience = n.total - n.skipped - n.cancelled;
  switch (c.status) {
    case "draft":
      return "Not sent yet. Finish it when you're ready; the list is checked again before it goes.";
    case "scheduled":
      if (n.pending === 0) return "Nobody is left to send to: everyone queued was taken off. Duplicate it to start again.";
      return `Goes to ${audience} ${audience === 1 ? "person" : "people"} ${c.scheduledAt ? formatTeamTime(c.scheduledAt) : "within a minute"}. Pause or cancel any time before then.`;
    case "sending":
      return `${n.sent} of ${audience} sent so far, ${c.dailyLimit} a weekday during business hours. ${n.pending ? `${n.pending} still to go, ${sendDays(n.pending, c.dailyLimit)}.` : "Finishing up."}`;
    case "paused":
      return `Paused with ${n.pending} still waiting. Nothing more goes out until you resume.`;
    case "cancelled":
      return `Cancelled. ${n.sent} ${n.sent === 1 ? "email had" : "emails had"} gone out; nobody else gets it.`;
    default: {
      const replied = n.replied ? `${people(n.replied)} replied.` : "No replies yet.";
      // Finished at its maximum: say plainly that the rest were not emailed.
      const heldBack = c.recipients.filter((r) => r.status === "skipped" && isHeldBack(r.skipReason)).length;
      const held = heldBack ? ` ${people(heldBack)} ${heldBack === 1 ? "was" : "were"} held back because it reached its maximum; duplicate it to email them.` : "";
      return `Sent to ${n.sent} ${n.sent === 1 ? "person" : "people"} ${c.finishedAt ? formatTeamTime(c.finishedAt) : ""}. ${replied}${held}`.replace(/\s+\./, ".");
    }
  }
}

function settingsOf(c: CampaignDetail, extras: CampaignExtras): CampaignSettingsValue {
  return {
    // Only when the CRM can store them; the AI's instructions only on a batch it wrote.
    ...(extras.available ? { maxLeads: extras.maxLeads } : {}),
    ...(extras.available && isAgentCampaign(c.createdBy) ? { agentNote: extras.agentNote } : {}),
    accountId: c.accountId ?? "",
    dailyLimit: c.dailyLimit,
    perMinute: c.perMinute,
    includeSignature: c.includeSignature,
    subject: c.subject,
    body: c.bodyText,
    followUp: c.followUpAfterDays && c.followUpBody ? { days: c.followUpAfterDays, subject: c.followUpSubject ?? "", body: c.followUpBody, more: c.followUpMore } : null,
  };
}

/** Why people were left out, most common first: "Unsubscribed (2)". */
function skipReasons(c: CampaignDetail): string[] {
  const counts = new Map<string, number>();
  for (const r of c.recipients) {
    const why = r.status === "skipped" ? r.skipReason || "Held back by a rule" : r.skipReason?.startsWith("Follow-up skipped") ? r.skipReason : null;
    if (why) counts.set(why, (counts.get(why) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([why, n]) => (n > 1 ? `${why} (${n})` : why));
}

/** Highlights {{fields}} in a template so the stored message reads as what it is. */
function Template({ text }: { text: string }) {
  const parts = text.split(/(\{\{[^}]*\}\})/g);
  return (
    <p className="text-[16px] leading-relaxed whitespace-pre-wrap text-[var(--color-text)]">
      {parts.map((p, i) =>
        p.startsWith("{{") ? (
          <span key={i} className="rounded-[var(--radius-sm)] bg-[var(--color-steel)]/[0.12] px-1 font-mono text-[14px] text-[var(--color-steel)]">
            {p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        )
      )}
    </p>
  );
}

export default async function CampaignPage({ params, searchParams }: CampaignPageProps) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const demo = sp.demo === "1" && process.env.NODE_ENV !== "production";
  const c = demo ? DEMO_CAMPAIGNS.find((x) => x.id === id) ?? null : UUID.test(id) ? await getCampaign(id) : null;
  if (!c) notFound();

  const n = c.counts;
  const audience = Math.max(1, n.total - n.skipped - n.cancelled);
  const rate = n.sent ? Math.round((n.replied / n.sent) * 100) : null;
  const q = demo ? "?demo=1" : "";
  // The address's own limit today (Settings), the team's sending hours, and this campaign's extras.
  const [limits, sendSettings, extras, leftOut] = demo
    ? [new Map(), DEFAULT_SEND_SETTINGS, { maxLeads: null, agentNote: "", available: false } as CampaignExtras, null]
    : await Promise.all([getMailboxLimits(), getSendSettings(), getCampaignExtras(c.id), getCampaignSuppressions(c.id)]);
  const mailboxCap = capToday(limits, c.accountId);

  // A draft is a list of emails to read, edit and send, all on this page (2026-11-16).
  if (c.status === "draft") {
    const ready = c.recipients.filter((r) => r.status === "pending").length;
    // The signature the sender adds, shown under each email so nobody types their own.
    const accounts = demo ? DEMO_ACCOUNTS : await getSendingAccounts();
    const account = accounts.find((a) => a.id === c.accountId);
    const signature = account?.signatureName.trim()
      ? signatureText({ name: account.signatureName, title: account.signatureTitle, address: account.address, phone: account.signaturePhone, lines: account.signatureLines })
      : "";
    // Everything else these emails carry, so approving the list approves all of it.
    const followUps = c.followUpBody && c.followUpAfterDays ? 1 + c.followUpMore.length : 0;
    // What a person should look at before approving, from the saved words (no AI involved).
    const flags: Record<string, string[]> = {};
    if (!demo) {
      const pendingRows = c.recipients.filter((r) => r.status === "pending");
      const supabase = await createServerSupabaseClient();
      const [research, peers] = await Promise.all([
        getResearch(supabase, pendingRows.flatMap((r) => (r.leadId ? [r.leadId] : []))),
        campaignPeers(supabase, c.id).catch(() => []),
      ]);
      const shared = `${c.subject}\n${c.bodyText}`;
      for (const r of pendingRows) {
        const shown = renderRecipient(r, c.subject, c.bodyText);
        const me = factsFromMerge(r.merge);
        const mixUp = recipientMixUp(shown.subject, shown.body, me, peers.filter((p) => p.id !== r.id), shared);
        const found = [
          ...(mixUp ? [`This looks written for someone else: ${mixUp}. It will not be sent as it is.`] : []),
          ...reviewFlags(shown.subject, shown.body, me, r.leadId ? (research.get(r.leadId) ?? null) : null, shared),
        ];
        if (found.length) flags[r.id] = found;
      }
    }
    const alsoGoes = [
      ...(followUps ? [`${followUps === 1 ? "a follow-up" : `${followUps} follow-ups`} to anyone who doesn’t reply (first after ${c.followUpAfterDays} days)`] : []),
      ...(c.attachments.length ? [`attached: ${c.attachments.map((a) => a.name).join(", ")}`] : []),
      "an unsubscribe link on each",
    ];
    const layout = await getLayoutPrefs();
    return (
      <div className="group/review">
        <Link href={`/admin/campaigns${q}`} className="btn-quiet mb-4 inline-flex items-center gap-1.5 text-[15px]">
          <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M9 3L5 7l4 4" /></svg>
          All campaigns
        </Link>
        {/* "Focus on the emails" in the list folds this header and the settings away (lg and up). */}
        <div className="lg:group-has-[[data-review-focus=true]]/review:hidden">
        <AdminHeader
          title={`${ready} ${ready === 1 ? "email" : "emails"} ready`}
          subtitle={c.fromAddress ? `From ${c.fromAddress}. Nothing goes out until you send.` : "Nothing goes out until you send."}
          actions={<CampaignControls id={c.id} status={c.status} hasFollowUp={Boolean(c.followUpAfterDays)} demo={demo} />}
        />
        <div className="mb-5">
          <CampaignSettings
            id={c.id}
            status={c.status}
            value={settingsOf(c, extras)}
            accounts={accounts.filter((a) => a.status === "active").map((a) => ({ id: a.id, address: a.address }))}
            mailboxCap={mailboxCap}
            sharedUsers={c.recipients.filter((r) => r.status === "pending" && (r.subjectOverride === null || r.bodyOverride === null)).length}
            extraFields={[...new Set(c.recipients.flatMap((r) => Object.keys(r.merge)))]}
            draft
            demo={demo}
          />
        </div>
        {leftOut && (
          <div className="mb-5">
            <CampaignLeaveOut id={c.id} entries={leftOut} editable demo={demo} />
          </div>
        )}
        </div>
        {/* Changing the shared words above re-reads the list, so every email shows as it now goes out. */}
        <ReviewList key={`${c.subject}\u0000${c.bodyText}`} campaignId={c.id} fromAddress={c.fromAddress} subject={c.subject} body={c.bodyText} dailyLimit={c.dailyLimit} mailboxCap={mailboxCap} extras={alsoGoes} flags={flags} includeSignature={c.includeSignature} signature={signature} recipients={c.recipients} agentDraft={(c.createdBy ?? "").startsWith("agent:")} demo={demo} measure={panelWidth(layout, "reviewMeasure")} focused={isCollapsed(layout, "reviewSettings")} />
      </div>
    );
  }

  const live = c.status === "sending" || c.status === "scheduled" || c.status === "paused";
  const steps = followUpCount({ followUpAfterDays: c.followUpAfterDays, followUpBody: c.followUpBody, moreCount: c.followUpMore.length });
  const followUpsWaiting = c.recipients.filter((r) => r.status === "sent" && !r.repliedAt && r.step <= steps).length;
  const now = new Date();
  const sentSoFarToday = live && !demo ? await sentToday(c.id) : 0;
  const doing = campaignActivity({
    status: c.status,
    pending: n.pending,
    sentToday: sentSoFarToday,
    dailyLimit: c.dailyLimit,
    scheduledAt: c.scheduledAt,
    followUpsWaiting,
    now,
    tz: TEAM_TZ,
    window: sendSettings.window,
    maxLeads: extras.maxLeads,
    firstEmailsSent: n.sent,
  });
  // When each queued email is expected to go: the sender's own arithmetic, repeated for the page.
  const expected: Record<string, string> = {};
  if (c.status === "sending" || c.status === "scheduled") {
    const allQueued = c.recipients.filter((r) => r.status === "pending" && !r.sentAt);
    // Waiting on another campaign's email to the same address: no time to promise, so say why.
    for (const r of allQueued) if (isQueueHoldNote(r.error)) expected[r.id] = r.error!;
    const queuedRows = allQueued.filter((r) => !isQueueHoldNote(r.error));
    const times = expectedSendTimes({
      now,
      tz: TEAM_TZ,
      window: sendSettings.window,
      dailyLimit: Math.min(c.dailyLimit, mailboxCap),
      sentToday: sentSoFarToday,
      queued: queuedRows.length,
      notBefore: c.scheduledAt ? new Date(c.scheduledAt) : null,
      maxLeads: extras.maxLeads,
      firstEmailsSent: n.sent,
    });
    queuedRows.forEach((r, i) => {
      const at = times[i];
      expected[r.id] = at ? `Expected ${expectedWords(at, now, TEAM_TZ)}` : `Past this campaign's maximum of ${extras.maxLeads} people: it will be marked held back, not sent`;
    });
  }
  const expectedNote = `Expected times follow this campaign's pace of ${c.dailyLimit} a weekday between ${hourWords(sendSettings.window.startHour)} and ${hourWords(sendSettings.window.endHour)} Eastern. They move if the sending address reaches its own daily limit of ${mailboxCap} across all campaigns, and every email is checked again right before it goes.`;
  const reasons = skipReasons(c);
  const editable = c.status === "paused" || c.status === "scheduled";
  const activeAccounts = editable ? (demo ? DEMO_ACCOUNTS : await getSendingAccounts()).filter((a) => a.status === "active").map((a) => ({ id: a.id, address: a.address })) : [];

  return (
    <>
      {c.status === "sending" && <AutoRefresh />}
      <Link href={`/admin/campaigns${q}`} className="btn-quiet mb-4 inline-flex items-center gap-1.5 text-[15px]">
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"><path d="M9 3L5 7l4 4" /></svg>
        All campaigns
      </Link>
      <AdminHeader title={c.name || c.subject || "Untitled"} subtitle={lede(c)} actions={<CampaignControls id={c.id} status={c.status} hasFollowUp={Boolean(c.followUpAfterDays)} demo={demo} />} />

      {c.status === "paused" && (
        <div role="status" className="card mb-5 shadow-[inset_4px_0_0_var(--color-warm)] px-5 py-4 sm:px-6">
          <div className="text-[17px] font-semibold text-[var(--color-text)]">Why it&rsquo;s paused: {pauseReasonWords(c.pauseReason)}</div>
          {c.pauseReason && <p className="mt-1 text-[15px] text-[var(--color-text-dim)]">What the mail server said: {c.pauseReason}</p>}
          <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">You can change anything below while it&rsquo;s paused. Resume checks every queued email against the do-not-contact list first.</p>
        </div>
      )}

      {/* Hero: where it stands */}
      <div className="card relative overflow-hidden">
        <span aria-hidden="true" className="absolute top-0 bottom-0 left-0 flex w-[5px] flex-col">
          <i className="flex-[5] bg-[var(--color-accent-fill)]" />
          <i className="flex-[3] bg-[var(--color-livery-orange)]" />
          <i className="flex-[2] bg-[var(--color-livery-red)]" />
        </span>
        <div className="grid gap-6 py-6 pr-6 pl-8 sm:pl-9 md:grid-cols-[minmax(0,1fr)_220px]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3 text-[14.5px] text-[var(--color-text-muted)]">
              <StatusPill label={CAMPAIGN_STATUS_LABEL[c.status]} tone={campaignTone(c.status)} />
              {c.fromAddress && <span>From {c.fromAddress}</span>}
              <span className="text-[var(--color-text-dim)]">{c.dailyLimit} a weekday</span>
            </div>
            <p className="mt-3 text-[16px] text-[var(--color-text)]">{doing}</p>
            {c.status === "sending" && c.pauseReason === BOUNCE_CHECK_FAILED && (
              <p role="status" className="mt-1 text-[15px] text-[var(--color-hot)]">
                {c.pauseReason}
              </p>
            )}
            {c.status === "sending" && <p className="mt-1 text-[15px] text-[var(--color-text-dim)]">To change anything, pause it first.</p>}
            {(
              <>
                <div className="mt-5 h-2 w-full overflow-hidden rounded-full bg-[var(--color-bg-hover-strong)]" role="progressbar" aria-valuemin={0} aria-valuemax={audience} aria-valuenow={n.sent + n.failed} aria-label="Sent so far">
                  <div className="flex h-full">
                    <i className="block bg-[var(--color-steel)]" style={{ width: `${(n.sent / audience) * 100}%` }} />
                    <i className="block bg-[var(--color-hot)]" style={{ width: `${(n.failed / audience) * 100}%` }} />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[15px] text-[var(--color-text-muted)]">
                  <span>
                    <b className="tabular font-semibold text-[var(--color-text)]">{n.sent}</b> sent
                  </span>
                  {n.pending > 0 && (
                    <span>
                      <b className="tabular font-semibold text-[var(--color-text)]">{n.pending}</b> queued
                    </span>
                  )}
                  {n.failed > 0 && (
                    <span className="text-[var(--color-hot)]">
                      <b className="tabular font-semibold">{n.failed}</b> failed
                    </span>
                  )}
                  {n.skipped > 0 && (
                    <span>
                      <b className="tabular font-semibold text-[var(--color-text)]">{n.skipped}</b> left out
                    </span>
                  )}
                  {n.followUpsSent > 0 && (
                    <span>
                      <b className="tabular font-semibold text-[var(--color-text)]">{n.followUpsSent}</b> followed up
                    </span>
                  )}
                </div>
              </>
            )}
            {reasons.length > 0 && (
              <p className="mt-2 text-[15px] text-[var(--color-text-dim)]">Left out: {reasons.slice(0, 6).join("; ")}{reasons.length > 6 ? "; and more below" : ""}.</p>
            )}
            {c.status !== "cancelled" && <ReminderChange id={c.id} days={c.followUpReminderDays} demo={demo} />}
            {c.followUpAfterDays && (
              <p className="mt-3 text-[15px] text-[var(--color-text-dim)]">
                {c.followUpMore.length
                  ? `Follows up ${c.followUpMore.length + 1} times (${[c.followUpAfterDays, ...c.followUpMore.map((m) => m.days)].join(", then ")} days apart) until they reply.`
                  : `Follows up after ${c.followUpAfterDays} days with anyone who hasn’t replied.`}
              </p>
            )}
          </div>
          {(
            <div className="md:border-l md:border-[var(--color-border)] md:pl-6 md:text-right">
              <div className="tabular text-[30px] leading-[1.1] font-light tracking-[-0.03em] text-[var(--color-steel)]">{rate === null ? "—" : `${rate}%`}</div>
              <div className="text-[14px] text-[var(--color-text-dim)]">replied</div>
              <div className="mt-1 text-[14px] text-[var(--color-text-muted)]">
                {n.replied} of {n.sent}
              </div>
            </div>
          )}
        </div>
      </div>

      {editable && (
        <div className="mt-[34px]">
          <CampaignSettings
            id={c.id}
            status={c.status}
            value={settingsOf(c, extras)}
            accounts={activeAccounts}
            mailboxCap={mailboxCap}
            sharedUsers={c.recipients.filter((r) => r.status === "pending" && (r.subjectOverride === null || r.bodyOverride === null)).length}
            extraFields={[...new Set(c.recipients.flatMap((r) => Object.keys(r.merge)))]}
            draft={false}
            demo={demo}
          />
        </div>
      )}

      {leftOut && (
        <div className="mt-[34px]">
          <CampaignLeaveOut id={c.id} entries={leftOut} editable={editable} demo={demo} />
        </div>
      )}

      <RecipientTable recipients={c.recipients} expected={expected} expectedNote={expectedNote} />

      {/* The message as written, with its fields */}
      <section aria-labelledby="message" className="mt-[34px] grid gap-6 lg:grid-cols-2">
        <div className="card p-5 sm:p-6">
          <h2 id="message" className="text-[17px] font-semibold text-[var(--color-text)]">
            The email
          </h2>
          <div className="mt-3 text-[14px] text-[var(--color-text-dim)]">Subject</div>
          <div className="text-[16px] font-semibold text-[var(--color-text)]">
            <Template text={c.subject} />
          </div>
          <div className="mt-4 text-[14px] text-[var(--color-text-dim)]">Message</div>
          <div className="well mt-1 px-4 py-3">
            <Template text={c.bodyText} />
          </div>
          {c.attachments.length > 0 && (
            <p className="mt-3 text-[15px] text-[var(--color-text-muted)]">Attached: {c.attachments.map((a) => a.name).join(", ")}</p>
          )}
        </div>
        {c.followUpBody && (
          <div className="card p-5 sm:p-6">
            <h2 className="text-[17px] font-semibold text-[var(--color-text)]">The follow-up</h2>
            <div className="mt-3 text-[14px] text-[var(--color-text-dim)]">Subject</div>
            <div className="text-[16px] text-[var(--color-text)]">{c.followUpSubject || `Re: ${c.subject}`}</div>
            <div className="mt-4 text-[14px] text-[var(--color-text-dim)]">Message, after {c.followUpAfterDays ?? "—"} days</div>
            <div className="well mt-1 px-4 py-3">
              <Template text={c.followUpBody} />
            </div>
          </div>
        )}
        {c.followUpBody &&
          c.followUpMore.map((step, i) => (
            <div key={i} className="card p-5 sm:p-6">
              <h2 className="text-[17px] font-semibold text-[var(--color-text)]">Follow-up {i + 2}</h2>
              <div className="mt-3 text-[14px] text-[var(--color-text-dim)]">Subject</div>
              <div className="text-[16px] text-[var(--color-text)]">{step.subject || `Re: ${c.subject}`}</div>
              <div className="mt-4 text-[14px] text-[var(--color-text-dim)]">Message, {step.days} days after the one before</div>
              <div className="well mt-1 px-4 py-3">
                <Template text={step.body} />
              </div>
            </div>
          ))}
      </section>
    </>
  );
}
