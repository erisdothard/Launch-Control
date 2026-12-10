"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { LeadProposal } from "@/lib/proposals/server";
import { PANEL_COPY as C, fill } from "@/lib/proposals/copy";
import { needsPhoto } from "@/lib/proposals/conceptTheme";
import { approveProposalAction, queueProposalAction, saveProposalTextAction, type ProposalEdits } from "./proposalActions";

// Build proposal on the lead page. Max gives a website (or links and a brief) and presses Build; the
// worker captures, builds, reviews and iterates, writing progress to the row, which this panel
// polls. When it's ready: the score, both links, the text to edit, Approve, then Copy link.

const WORKING = new Set(["queued", "capturing", "building", "reviewing"]);
const POLL_MS = 5000;
const STEPS = ["capturing", "building", "reviewing", "ready"] as const;

interface ProposalPanelProps {
  leadId: string;
  website: string;
  proposal: LeadProposal | null;
}

function BuildForm({ leadId, website, previous, onDone }: { leadId: string; website: string; previous: LeadProposal | null; onDone: () => void }) {
  const [url, setUrl] = useState(previous?.inputUrl || website);
  const [links, setLinks] = useState(previous?.inputLinks.join("\n") ?? "");
  const [brief, setBrief] = useState(previous?.inputBrief ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const submit = () =>
    start(async () => {
      setError(null);
      const r = await queueProposalAction(leadId, { url, links, brief });
      if (r.ok) onDone();
      else setError(r.error);
    });
  return (
    <div className="mt-4 flex flex-col gap-4">
      <label className="flex flex-col gap-1.5 text-sm text-[var(--color-text-dim)]">
        {C.url}
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="example.com" className="field" inputMode="url" />
        <span className="text-[13px]">{C.urlHint}</span>
      </label>
      <label className="flex flex-col gap-1.5 text-sm text-[var(--color-text-dim)]">
        {C.links}
        <textarea value={links} onChange={(e) => setLinks(e.target.value)} rows={3} className="field" />
        <span className="text-[13px]">{C.linksHint}</span>
      </label>
      <label className="flex flex-col gap-1.5 text-sm text-[var(--color-text-dim)]">
        {C.brief}
        <textarea value={brief} onChange={(e) => setBrief(e.target.value)} rows={6} maxLength={20000} className="field" />
        <span className="text-[13px]">{C.briefHint}</span>
      </label>
      <div>
        <button type="button" onClick={submit} disabled={pending} className="btn btn-primary">
          {previous ? C.rebuild : C.build}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-[15px] text-[var(--color-hot)]">
          {error}
        </p>
      )}
    </div>
  );
}

function Progress({ proposal }: { proposal: LeadProposal }) {
  const at = STEPS.indexOf(proposal.status as (typeof STEPS)[number]);
  return (
    <div className="mt-4" aria-live="polite">
      <ol className="m-0 flex list-none flex-wrap gap-2 p-0">
        {STEPS.slice(0, 3).map((s, i) => (
          <li
            key={s}
            className={`rounded-[var(--radius-sm)] px-2.5 py-1 font-mono text-[12px] uppercase tracking-wider ${
              i < at ? "bg-[var(--color-bg-secondary)] text-[var(--color-text-dim)]" : i === at ? "bg-[var(--color-accent-fill)] text-[var(--color-on-accent)]" : "text-[var(--color-text-dim)]"
            }`}
          >
            {C.status[s]}
          </li>
        ))}
      </ol>
      <p className="mt-3 text-[15px] text-[var(--color-text-muted)]">{proposal.status === "queued" ? C.status.queued : proposal.stage}</p>
    </div>
  );
}

function Editor({ proposal, onSaved }: { proposal: LeadProposal; onSaved: () => void }) {
  const p = proposal.proposal!;
  const site = proposal.site!;
  const [edits, setEdits] = useState<ProposalEdits>({
    headline: p.headline,
    intro: p.intro,
    heroTitle: site.hero.title,
    heroBody: site.hero.body,
    sections: p.sections.map((s) => ({ id: s.id, title: s.title, body: s.body, points: s.points.join("\n") })),
  });
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const setSection = (i: number, key: "title" | "body" | "points", value: string) =>
    setEdits((e) => ({ ...e, sections: e.sections.map((s, j) => (j === i ? { ...s, [key]: value } : s)) }));
  const save = () =>
    start(async () => {
      const r = await saveProposalTextAction(proposal.id, edits);
      setNote(r.ok ? C.saved : r.error);
      if (r.ok) onSaved();
    });
  const field = "flex flex-col gap-1.5 text-sm text-[var(--color-text-dim)]";
  return (
    <details className="mt-5 border-t border-[var(--color-border)] pt-4">
      <summary className="cursor-pointer text-[15px] font-semibold text-[var(--color-text)]">{C.edit}</summary>
      <div className="mt-4 flex flex-col gap-4">
        <label className={field}>
          {C.headline}
          <input className="field" value={edits.headline} maxLength={120} onChange={(e) => setEdits({ ...edits, headline: e.target.value })} />
        </label>
        <label className={field}>
          {C.introLabel}
          <textarea className="field" rows={3} value={edits.intro} maxLength={700} onChange={(e) => setEdits({ ...edits, intro: e.target.value })} />
        </label>
        {edits.sections.map((s, i) => (
          <fieldset key={s.id} className="flex flex-col gap-3 border-t border-[var(--color-border)] pt-4">
            <legend className="font-mono text-[12px] uppercase tracking-wider text-[var(--color-text-dim)]">{String(i + 1).padStart(2, "0")}</legend>
            <label className={field}>
              {C.sectionTitle}
              <input className="field" value={s.title} maxLength={80} onChange={(e) => setSection(i, "title", e.target.value)} />
            </label>
            <label className={field}>
              {C.sectionBody}
              <textarea className="field" rows={3} value={s.body} maxLength={900} onChange={(e) => setSection(i, "body", e.target.value)} />
            </label>
            <label className={field}>
              {C.sectionPoints}
              <textarea className="field" rows={4} value={s.points} onChange={(e) => setSection(i, "points", e.target.value)} />
            </label>
          </fieldset>
        ))}
        <fieldset className="flex flex-col gap-3 border-t border-[var(--color-border)] pt-4">
          <label className={field}>
            {C.heroTitle}
            <input className="field" value={edits.heroTitle} maxLength={90} onChange={(e) => setEdits({ ...edits, heroTitle: e.target.value })} />
          </label>
          <label className={field}>
            {C.heroBody}
            <textarea className="field" rows={3} value={edits.heroBody} maxLength={360} onChange={(e) => setEdits({ ...edits, heroBody: e.target.value })} />
          </label>
        </fieldset>
        <div className="flex items-center gap-3">
          <button type="button" onClick={save} disabled={pending} className="btn btn-secondary btn-sm">
            {C.save}
          </button>
          {note && <span className="text-sm text-[var(--color-text-muted)]">{note}</span>}
        </div>
      </div>
    </details>
  );
}

function qaProblems(playbook: NonNullable<LeadProposal["playbook"]>): string[] {
  const P: Record<string, string> = C.playbook.problem;
  const out: string[] = [];
  if (playbook.qa?.error) out.push(C.playbook.unmeasured);
  for (const [view, v] of Object.entries(playbook.qa?.views ?? {})) {
    for (const name of v.failed) if (P[name]) out.push(fill(P[name], { view }));
  }
  return out;
}

/** What each step of the site playbook did on this build. */
function BuildSteps({ proposal }: { proposal: LeadProposal }) {
  const pb = proposal.playbook;
  if (!pb) return null;
  const B = C.playbook;
  const problems = qaProblems(pb);
  const rows: { label: string; text: string; bad?: boolean }[] = [
    {
      label: B.inventory,
      text: fill(B.inventoryLine, { pages: String(pb.inventory.pages), photos: String(pb.inventory.photos), colours: String(pb.inventory.colours), site: pb.inventory.has_site ? B.hasSite : B.noSite }),
    },
    { label: B.look, text: fill(B.lookLine, { ground: pb.look.ground, type: pb.look.type, shape: pb.look.shape, hero: pb.look.hero }) },
    { label: B.copy, text: fill(B.copyLine, { count: String(proposal.site?.toConfirm.length ?? 0) }) },
    { label: B.images, text: pb.images.sharpened > 0 ? fill(B.sharpened, { count: String(pb.images.sharpened) }) : B.notSharpened },
    { label: B.qa, text: !pb.qa ? B.qaNone : pb.qa.passed ? B.qaPass : fill(B.qaFail, { problems: problems.join(", ") }), bad: Boolean(pb.qa && !pb.qa.passed) },
  ];
  return (
    <div className="mt-4">
      <p className="text-sm font-semibold text-[var(--color-text)]">{B.title}</p>
      <dl className="mt-1.5 grid grid-cols-1 gap-x-4 gap-y-1.5 text-[14px] sm:grid-cols-[8.5rem_1fr]">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="text-[var(--color-text-dim)]">{r.label}</dt>
            <dd className={`m-0 ${r.bad ? "text-[var(--color-hot)]" : "text-[var(--color-text-muted)]"}`}>{r.text}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function Ready({ proposal, onChange }: { proposal: LeadProposal; onChange: () => void }) {
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const approve = () =>
    start(async () => {
      const r = await approveProposalAction(proposal.id);
      if (r.ok) onChange();
      else setError(r.error);
    });
  const copy = async () => {
    if (!proposal.links) return;
    try {
      await navigator.clipboard.writeText(proposal.links.concept);
      setCopied(true);
    } catch {
      setError(C.copyFailed);
    }
  };
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
        {proposal.reviewScore !== null && (
          <p className="text-[15px] text-[var(--color-text-muted)]">
            {C.score}{" "}
            <span className="font-mono text-[22px] font-semibold text-[var(--color-text)]">{proposal.reviewScore.toFixed(1)}</span>
            <span className="font-mono text-[var(--color-text-dim)]">/10</span>
            <span className="ml-2 text-sm text-[var(--color-text-dim)]">
              {proposal.rounds} {C.rounds}
            </span>
          </p>
        )}
        {proposal.approvedAt && <span className="font-mono text-[12px] uppercase tracking-wider text-[var(--color-success)]">{C.approved}</span>}
      </div>
      {proposal.links && (
        <div className="mt-3 flex flex-wrap gap-3">
          <a href={proposal.links.concept} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
            {C.concept}
          </a>
          <a href={proposal.links.proposal} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
            {C.proposal}
          </a>
        </div>
      )}
      <BuildSteps proposal={proposal} />
      {proposal.site && proposal.site.toConfirm.length > 0 && (
        <div className="mt-4">
          <p className="text-sm font-semibold text-[var(--color-text)]">{C.toConfirm}</p>
          <ul className="mt-1.5 list-disc pl-5 text-[14px] text-[var(--color-text-muted)]">
            {proposal.site.toConfirm.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </div>
      )}
      {proposal.reviewNotes && (
        <details className="mt-3">
          <summary className="cursor-pointer text-sm text-[var(--color-text-dim)]">{C.reviewNotes}</summary>
          <p className="mt-2 whitespace-pre-line text-[14px] text-[var(--color-text-muted)]">{proposal.reviewNotes}</p>
        </details>
      )}
      {proposal.proposal && proposal.site && <Editor proposal={proposal} onSaved={onChange} />}
      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-[var(--color-border)] pt-4">
        {!proposal.approvedAt && (!proposal.site || needsPhoto(proposal.site)) ? (
          <p className="m-0 text-sm text-[var(--color-hot)]">{C.needsPhoto}</p>
        ) : !proposal.approvedAt ? (
          <>
            <button type="button" onClick={approve} disabled={pending} className="btn btn-primary btn-sm">
              {C.approve}
            </button>
            <span className="text-sm text-[var(--color-text-dim)]">{C.approveFirst}</span>
          </>
        ) : (
          proposal.links && (
            <>
              <button type="button" onClick={copy} className="btn btn-primary btn-sm">
                {copied ? C.copied : C.copy}
              </button>
              <code className="min-w-0 break-all text-[12px] text-[var(--color-text-dim)]">{proposal.links.concept}</code>
            </>
          )
        )}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[15px] text-[var(--color-hot)]">
          {error}
        </p>
      )}
    </div>
  );
}

export default function ProposalPanel({ leadId, website, proposal }: ProposalPanelProps) {
  const router = useRouter();
  const [rebuilding, setRebuilding] = useState(false);
  const working = proposal !== null && WORKING.has(proposal.status);

  useEffect(() => {
    if (!working) return;
    const t = window.setInterval(() => router.refresh(), POLL_MS);
    return () => window.clearInterval(t);
  }, [working, router]);

  const refresh = () => {
    setRebuilding(false);
    router.refresh();
  };
  const showForm = proposal === null || proposal.status === "failed" || rebuilding;

  return (
    <section aria-labelledby="proposal-heading" className="card p-5 sm:p-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="proposal-heading" className="text-[17px] font-semibold text-[var(--color-text)]">
          {C.title}
        </h2>
        {proposal && !working && !rebuilding && proposal.status !== "failed" && (
          <button type="button" onClick={() => setRebuilding(true)} className="btn-quiet">
            {C.rebuild}
          </button>
        )}
      </div>
      {proposal === null && <p className="mt-2 text-[15px] text-[var(--color-text-dim)]">{C.intro}</p>}
      {proposal?.status === "failed" && !rebuilding && (
        <p role="alert" className="mt-2 text-[15px] text-[var(--color-hot)]">
          {C.status.failed}: {proposal.error}
        </p>
      )}
      {working && <Progress proposal={proposal} />}
      {proposal?.status === "ready" && !rebuilding && <Ready proposal={proposal} onChange={refresh} />}
      {showForm && <BuildForm leadId={leadId} website={website} previous={proposal} onDone={refresh} />}
    </section>
  );
}
