import Link from "next/link";
import LocalDate from "@/components/admin/LocalDate";
import { LEADGEN_STAGE_LABELS } from "@/lib/leadgen/catalog";
import type { LeadGenPipeline, PipelineStage, SegmentResult } from "@/lib/store/leadgenPipeline";

// The whole process on one screen (Max, Next list section 1): what the AI is doing, every stage with
// its count, what it found and rejected and why, segments with fit and results, and what happens next.

const STAGES: { key: PipelineStage; label: string; detail: string; href?: string }[] = [
  { key: "researching", label: "Researching", detail: "Searching maps and reading websites" },
  { key: "qualifying", label: "Qualifying", detail: "Judging each business against your brief" },
  { key: "finding_contacts", label: "Finding contacts", detail: "Kept, but no email found yet" },
  { key: "verifying", label: "Verifying", detail: "Checked for past contact and researched before drafting" },
  { key: "drafting", label: "Drafting", detail: "Emails being rewritten at your request", href: "/admin/campaigns" },
  { key: "awaiting_approval", label: "Awaiting approval", detail: "First emails for you to approve", href: "/admin/campaigns" },
  { key: "scheduled", label: "Scheduled", detail: "Approved and queued to send", href: "/admin/campaigns" },
  { key: "sent", label: "Sent", detail: "First emails out", href: "/admin/campaigns" },
];

const SEGMENT_STATUS: Record<SegmentResult["status"], { label: string; className: string }> = {
  working: { label: "Working", className: "text-[var(--color-success)]" },
  testing: { label: "Testing", className: "text-[var(--color-warm)]" },
  ready: { label: "Ready", className: "text-[var(--color-steel)]" },
  proposed: { label: "Proposed", className: "text-[var(--color-text-dim)]" },
  needs_look: { label: "Needs a look", className: "text-[var(--color-hot)]" },
};

const STAGE_WORDS: Record<string, string> = {
  search: "listing",
  website: "website",
  contact: "contact details",
  scoring: "scoring",
  prior_contact: "past contact",
  qualifying: "fit",
};

const sectionTitle = "text-[17px] font-semibold text-[var(--color-text)]";
const muted = "text-sm text-[var(--color-text-muted)]";

function nowLine(p: LeadGenPipeline): { title: string; detail: string; live: boolean } {
  const run = p.latest;
  if (run && (run.status === "queued" || run.status === "running")) {
    const stage = run.status === "queued" ? "Waiting for the search server" : (LEADGEN_STAGE_LABELS[run.stage ?? ""] ?? run.stage ?? "Working");
    const what = run.criteria?.summary || run.brief || "the chosen states and business types";
    const counts =
      run.found > 0 ? ` So far: ${run.found} found${run.checked ? `, ${run.checked} websites read` : ""}.` : "";
    return { title: stage, detail: `Looking for ${what.replace(/\.$/, "")}.${counts}`, live: true };
  }
  if (p.writer?.status === "running") return { title: "Drafting first emails", detail: p.writer.decision, live: true };
  if (p.counts.drafting > 0)
    return { title: "Rewriting emails", detail: `${p.counts.drafting} email(s) you sent back are being rewritten.`, live: true };
  if (p.writer?.decision) return { title: "Idle between passes", detail: `Last writer pass: ${p.writer.decision}`, live: false };
  return { title: "Idle", detail: "Nothing is running. Write a brief below to start a search.", live: false };
}

function nextSteps(p: LeadGenPipeline): string[] {
  const c = p.counts;
  const out: string[] = [];
  const run = p.latest;
  if (run && (run.status === "queued" || run.status === "running")) {
    out.push("When this search finishes, the leads that pass qualifying land in Verifying and the rejected ones are listed below with why.");
  }
  if (c.awaiting_approval > 0) out.push(`${c.awaiting_approval} first email${c.awaiting_approval === 1 ? " is" : "s are"} waiting for your approval in Campaigns. Nothing sends until you approve.`);
  if (c.verifying > 0) out.push(`${c.verifying} lead${c.verifying === 1 ? " is" : "s are"} ready: the writer checks each against the do-not-contact list and past contact, researches it, and drafts a batch for you to review.`);
  if (c.scheduled > 0) out.push(`${c.scheduled} approved email${c.scheduled === 1 ? " is" : "s are"} queued and go out at the campaign's pace.`);
  if (c.finding_contacts > 0) out.push(`${c.finding_contacts} kept lead${c.finding_contacts === 1 ? " has" : "s have"} no email: call them or add the owner's address on the lead.`);
  if (p.heldBack > 0) out.push(`${p.heldBack} lead${p.heldBack === 1 ? " scores" : "s score"} too low for the writer and won't be emailed unless you start them by hand.`);
  if (out.length === 0) out.push("Nothing is waiting. Write a brief to find the next batch.");
  return out;
}

// The stages as one line of travel, left to right (top to bottom on narrow screens): a numbered stop
// for each, joined by a track that is lit as far as leads have got. The stop where work is
// happening now is raised and marked; stops with nothing in them stay quiet. Not eight equal tiles.
function StagePipeline({ p }: { p: LeadGenPipeline }) {
  // The furthest stage that holds anything: the track is lit up to there.
  const reached = STAGES.reduce((last, s, i) => (p.counts[s.key] > 0 || p.active.includes(s.key) ? i : last), -1);
  return (
    <ol className="flex flex-col xl:grid xl:grid-cols-8" aria-label="Lead gen stages, in order">
      {STAGES.map((s, i) => {
        const active = p.active.includes(s.key);
        const n = p.counts[s.key];
        const lit = i < reached;
        const last = i === STAGES.length - 1;
        const stop = active
          ? "bg-[var(--color-accent-fill)] text-[var(--color-on-accent-fill)] shadow-[0_0_0_5px_var(--color-accent-soft)]"
          : n > 0
            ? "bg-[var(--color-steel)] text-[var(--color-on-steel)]"
            : "bg-[var(--color-bg-secondary)] text-[var(--color-text-dim)] shadow-[inset_0_0_0_1px_var(--color-border-bright)]";
        const body = (
          <>
            {/* The stop and the track on to the next one */}
            <span className="relative flex shrink-0 flex-col items-center xl:flex-row xl:items-center">
              <span className={`relative z-10 grid h-9 w-9 shrink-0 place-items-center rounded-full text-[14px] font-semibold tabular ${stop}`}>
                {i + 1}
                {active && <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-[var(--color-accent-fill)] opacity-30 motion-reduce:animate-none" />}
              </span>
              {!last && (
                <span aria-hidden="true" className={`w-0.5 flex-1 xl:h-0.5 xl:w-auto ${lit ? "bg-[var(--color-steel)]" : "bg-[var(--color-border-bright)]"}`} />
              )}
              {!last && (
                <svg aria-hidden="true" width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={`absolute top-[13px] right-1 hidden xl:block ${lit ? "text-[var(--color-steel)]" : "text-[var(--color-text-dim)]"}`}>
                  <path d="M3 1.5L6.5 5 3 8.5" />
                </svg>
              )}
            </span>
            {/* What the stage is and how many are in it */}
            <span className={`flex min-w-0 flex-1 items-start justify-between gap-3 pb-5 xl:mt-3 xl:block xl:pr-3 xl:pb-0 ${last ? "pb-0" : ""}`}>
              <span className="min-w-0">
                <span className={`block text-[15px] leading-snug font-semibold ${n > 0 || active ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>{s.label}</span>
                {active && <span className="mt-0.5 block text-[14px] font-medium text-[var(--color-accent)]">Now</span>}
                <span className="mt-1 block text-[14px] leading-snug text-[var(--color-text-dim)] xl:hidden">{s.detail}</span>
              </span>
              <span className={`shrink-0 text-[24px] leading-none font-semibold tabular xl:mt-2 xl:block xl:text-[30px] ${n > 0 ? "text-[var(--color-text)]" : "text-[var(--color-text-dim)]"}`}>{n}</span>
              <span className="mt-2 hidden text-[14px] leading-snug text-[var(--color-text-dim)] xl:block">{s.detail}</span>
            </span>
          </>
        );
        const cls = `flex h-full gap-4 rounded-[var(--radius-md)] xl:block xl:px-2 xl:py-3 ${active ? "xl:bg-[var(--color-bg-raised)] xl:shadow-[var(--shadow-1)]" : ""}`;
        return (
          <li key={s.key} aria-current={active ? "step" : undefined}>
            {s.href && n > 0 ? (
              <Link href={s.href} className={`${cls} hover:bg-[var(--color-bg-hover)]`}>
                {body}
              </Link>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function FitBar({ score }: { score: number | null }) {
  if (score === null) return <span className="text-sm text-[var(--color-text-dim)]">–</span>;
  return (
    <span className="flex items-center gap-2">
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--color-bg-secondary)]" aria-hidden="true">
        <span className="block h-full bg-[var(--color-steel)]" style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
      </span>
      <span className="text-sm text-[var(--color-text)] tabular">{score}%</span>
    </span>
  );
}

function Segments({ segments }: { segments: SegmentResult[] }) {
  if (segments.length === 0) return null;
  return (
    <section aria-labelledby="segments-heading" className="card p-5 sm:p-6">
      <h2 id="segments-heading" className={sectionTitle}>
        Segments
      </h2>
      <p className={`mt-1 ${muted}`}>Fit is the AI&rsquo;s score for the segment (from your brief) or the average fit of its leads. Replies count real replies, not auto-replies.</p>
      <div className="mt-4 hidden md:block">
        <table className="w-full text-left text-sm">
          <thead className="text-[var(--color-text-dim)]">
            <tr>
              <th className="py-2 pr-4 font-normal">Segment</th>
              <th className="py-2 pr-4 font-normal">Fit</th>
              <th className="py-2 pr-4 font-normal">Status</th>
              <th className="py-2 pr-4 text-right font-normal">Leads</th>
              <th className="py-2 pr-4 text-right font-normal">Emailed</th>
              <th className="py-2 pr-4 text-right font-normal">Replies</th>
              <th className="py-2 text-right font-normal">You rejected</th>
            </tr>
          </thead>
          <tbody>
            {segments.map((s) => (
              <tr key={s.name} className="border-t border-[var(--color-border)]">
                <td className="py-2.5 pr-4 text-[15px] text-[var(--color-text)]">{s.name}</td>
                <td className="py-2.5 pr-4"><FitBar score={s.fitScore} /></td>
                <td className={`py-2.5 pr-4 ${SEGMENT_STATUS[s.status].className}`}>{SEGMENT_STATUS[s.status].label}</td>
                <td className="py-2.5 pr-4 text-right tabular">{s.leads}</td>
                <td className="py-2.5 pr-4 text-right tabular">{s.contacted}</td>
                <td className="py-2.5 pr-4 text-right tabular">
                  {s.replies}
                  {s.contacted > 0 && <span className="text-[var(--color-text-dim)]"> ({Math.round((s.replies / s.contacted) * 100)}%)</span>}
                </td>
                <td className="py-2.5 text-right tabular">{s.rejectedByTeam}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="mt-4 space-y-3 md:hidden">
        {segments.map((s) => (
          <li key={s.name} className="rounded-[var(--radius-sm)] bg-[var(--color-bg-secondary)] px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] font-medium text-[var(--color-text)]">{s.name}</span>
              <span className={`text-sm ${SEGMENT_STATUS[s.status].className}`}>{SEGMENT_STATUS[s.status].label}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-[var(--color-text-muted)] tabular">
              <FitBar score={s.fitScore} />
              <span>{s.leads} leads</span>
              <span>{s.contacted} emailed</span>
              <span>{s.replies} replies</span>
              {s.rejectedByTeam > 0 && <span>{s.rejectedByTeam} rejected by you</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function LatestSearchCard({ p }: { p: LeadGenPipeline }) {
  const run = p.latest;
  if (!run) return null;
  const c = run.criteria;
  return (
    <section aria-labelledby="latest-heading" className="card p-5 sm:p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="latest-heading" className={sectionTitle}>
          Latest search
        </h2>
        <span className="text-sm text-[var(--color-text-dim)]">
          <LocalDate iso={run.startedAt} options={{ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} />
        </span>
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { label: "Found", value: run.found },
          { label: "Websites read", value: run.checked },
          { label: "Kept", value: run.kept },
          { label: "Rejected", value: run.rejected },
        ].map((x) => (
          <div key={x.label} className="rounded-[var(--radius-sm)] bg-[var(--color-bg-secondary)] px-3.5 py-3">
            <dt className="text-sm text-[var(--color-text-dim)]">{x.label}</dt>
            <dd className="mt-1 text-[22px] leading-none font-light text-[var(--color-text)] tabular">{x.value}</dd>
          </div>
        ))}
      </dl>
      {c?.targetCount ? (
        <p className={`mt-3 ${muted}`}>
          You asked for {c.targetCount}; this search kept {run.kept}.
        </p>
      ) : null}

      {run.brief && (
        <div className="mt-5">
          <p className="text-sm text-[var(--color-text-dim)]">Your brief</p>
          <p className="mt-1 text-[15px] leading-relaxed whitespace-pre-line text-[var(--color-text)]">{run.brief}</p>
        </div>
      )}
      {c && (c.summary || c.reasoning || c.error) && (
        <div className="well mt-4 space-y-3 px-5 py-4">
          <p className="text-sm text-[var(--color-text-dim)]">What the AI understood</p>
          {c.summary && <p className="text-[15px] text-[var(--color-text)]">{c.summary}</p>}
          {c.reasoning && <p className="text-[15px] leading-relaxed text-[var(--color-text-muted)]">{c.reasoning}</p>}
          {c.error && <p className="text-sm text-[var(--color-warm)]">{c.error}</p>}
          <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            {c.size && (
              <div>
                <dt className="text-[var(--color-text-dim)]">Size that fits</dt>
                <dd className="text-[var(--color-text)]">{c.size}</dd>
              </div>
            )}
            {c.decisionMakerTitles.length > 0 && (
              <div>
                <dt className="text-[var(--color-text-dim)]">Contact</dt>
                <dd className="text-[var(--color-text)]">{c.decisionMakerTitles.join(", ")}</dd>
              </div>
            )}
            {c.searchKeywords.length > 0 && (
              <div>
                <dt className="text-[var(--color-text-dim)]">Searched for</dt>
                <dd className="text-[var(--color-text)]">{c.searchKeywords.join(" · ")}</dd>
              </div>
            )}
            {c.exclude.length > 0 && (
              <div>
                <dt className="text-[var(--color-text-dim)]">Leaves out</dt>
                <dd className="text-[var(--color-text)]">{c.exclude.join("; ")}</dd>
              </div>
            )}
          </dl>
        </div>
      )}

      {run.topReasons.length > 0 && (
        <div className="mt-5">
          <p className="text-sm text-[var(--color-text-dim)]">Why businesses were rejected</p>
          <ul className="mt-2 space-y-1.5">
            {run.topReasons.map((r) => (
              <li key={r.reason} className="flex items-baseline justify-between gap-3 text-[15px]">
                <span className="min-w-0 text-[var(--color-text-muted)]">{r.reason}</span>
                <span className="shrink-0 text-[var(--color-text)] tabular">{r.count}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Rejections({ p }: { p: LeadGenPipeline }) {
  if (p.rejections.length === 0 && p.humanRejections.length === 0) return null;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {p.rejections.length > 0 && (
        <section aria-labelledby="ai-rejections-heading" className="card p-5 sm:p-6">
          <h2 id="ai-rejections-heading" className={sectionTitle}>
            Rejected by the AI
          </h2>
          <p className={`mt-1 ${muted}`}>From the latest search. They aren&rsquo;t saved as leads and won&rsquo;t be emailed.</p>
          <ul className="mt-4 divide-y divide-[var(--color-border)]">
            {p.rejections.map((r) => (
              <li key={r.id} className="py-3">
                <p className="text-[15px] font-medium text-[var(--color-text)]">
                  {r.businessName}
                  {r.place && <span className="font-normal text-[var(--color-text-dim)]"> · {r.place}</span>}
                </p>
                <p className="mt-0.5 text-[15px] text-[var(--color-text-muted)]">{r.reason}</p>
                <p className="mt-0.5 text-[13px] text-[var(--color-text-dim)]">Decided on: {STAGE_WORDS[r.stage] ?? r.stage}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="human-rejections-heading" className="card p-5 sm:p-6">
        <h2 id="human-rejections-heading" className={sectionTitle}>
          What the AI is learning from you
        </h2>
        <p className={`mt-1 ${muted}`}>
          Leads you closed as &ldquo;Not a fit&rdquo;. The qualifier reads the most recent ones, with your reasons, before every search and avoids leads like them.
        </p>
        {p.humanRejections.length === 0 ? (
          <p className="mt-4 text-[15px] text-[var(--color-text-muted)]">None yet. Use &ldquo;Not a fit&rdquo; on a lead and say why.</p>
        ) : (
          <>
            <RejectionList rows={p.humanRejections.slice(0, SHOWN_REJECTIONS)} />
            {p.humanRejections.length > SHOWN_REJECTIONS && (
              <details className="mt-2">
                <summary className="cursor-pointer py-2 text-[15px] text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
                  Show all {p.humanRejections.length}
                </summary>
                <RejectionList rows={p.humanRejections.slice(SHOWN_REJECTIONS)} />
              </details>
            )}
          </>
        )}
      </section>
    </div>
  );
}

/** The newest team rejections shown before "Show all"; the rest would push the search off the page. */
const SHOWN_REJECTIONS = 5;

function RejectionList({ rows }: { rows: LeadGenPipeline["humanRejections"] }) {
  return (
    <ul className="mt-4 divide-y divide-[var(--color-border)]">
      {rows.map((r) => (
        <li key={r.id} className="py-3">
          <Link href={`/admin/leads/${r.id}`} className="text-[15px] font-medium text-[var(--color-text)] hover:underline">
            {r.businessName}
          </Link>
          {r.segment && <span className="text-sm text-[var(--color-text-dim)]"> · {r.segment}</span>}
          <p className="mt-0.5 text-[15px] text-[var(--color-text-muted)]">{r.reason || "No reason given"}</p>
        </li>
      ))}
    </ul>
  );
}

export default function PipelineBoard({ pipeline }: { pipeline: LeadGenPipeline }) {
  const now = nowLine(pipeline);
  return (
    <div className="mb-8 space-y-6">
      <section aria-labelledby="now-heading" className="card p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className={`mt-2 inline-flex h-2.5 w-2.5 shrink-0 rounded-full ${now.live ? "bg-[var(--color-accent)]" : "bg-[var(--color-border-bright)]"}`} aria-hidden="true" />
          <div className="min-w-0">
            <h2 id="now-heading" className="text-sm text-[var(--color-text-dim)]">
              Right now
            </h2>
            <p className="text-base font-medium text-[var(--color-text)]" aria-live="polite">
              {now.title}
            </p>
            <p className="mt-0.5 text-[15px] text-[var(--color-text-muted)]">{now.detail}</p>
          </div>
        </div>
        <div className="mt-5">
          <StagePipeline p={pipeline} />
        </div>
        <div className="mt-5 border-t border-[var(--color-border)] pt-4">
          <h3 className="text-sm text-[var(--color-text-dim)]">What happens next</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px] text-[var(--color-text-muted)]">
            {nextSteps(pipeline).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      </section>
      <LatestSearchCard p={pipeline} />
      <Segments segments={pipeline.segments} />
      <Rejections p={pipeline} />
    </div>
  );
}
