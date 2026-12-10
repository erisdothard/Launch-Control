"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { SITES_COPY as C } from "@/lib/sites/copy";
import { canSend, type SiteRow, type SiteState } from "@/lib/sites/sites";
import { addSiteAction, buildSiteAction, removeSiteAction } from "./actions";

const GRID = "md:grid md:grid-cols-[minmax(0,1.5fr)_8.5rem_10rem_minmax(0,2.2fr)] md:items-center md:gap-6";
const COPIED_MS = 1600;

const STATE_DOT: Record<SiteState, string> = {
  ready: "bg-[var(--color-success)]",
  approved: "bg-[var(--color-success)]",
  not_approved: "bg-[var(--color-text-dim)]",
  needs_photos: "bg-[var(--color-hot)]",
  building: "bg-[var(--color-warm)]",
  failed: "bg-[var(--color-hot)]",
};

function Status({ state }: { state: SiteState }) {
  return (
    <span className={`inline-flex items-center gap-2 text-[15px] ${canSend(state) ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>
      <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${STATE_DOT[state]}`} />
      {C.state[state]}
    </span>
  );
}

function CopyLink({ link }: { link: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), COPIED_MS);
    } catch {
      setCopied(false);
    }
  }
  return (
    <button type="button" className="btn btn-sm btn-secondary max-md:min-h-11" onClick={copy} aria-live="polite">
      {copied ? C.copied : C.copy}
    </button>
  );
}

function RemoveButton({ onClick, disabled }: { onClick: () => void; disabled: boolean }) {
  return (
    <button type="button" className="ml-auto min-h-11 px-2 text-[15px] text-[var(--color-text-dim)] underline-offset-4 hover:text-[var(--color-text)] hover:underline disabled:opacity-50" onClick={onClick} disabled={disabled}>
      {C.remove}
    </button>
  );
}

function BuildSite() {
  const [company, setCompany] = useState("");
  const [url, setUrl] = useState("");
  const [links, setLinks] = useState("");
  const [brief, setBrief] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [queued, setQueued] = useState(false);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setQueued(false);
    startTransition(async () => {
      const result = await buildSiteAction({ company, url, links, brief });
      if (!result.ok) return setError(result.error);
      setCompany("");
      setUrl("");
      setLinks("");
      setBrief("");
      setQueued(true);
    });
  }

  return (
    <form onSubmit={submit} className="card mt-6 px-4 py-5 sm:px-6">
      <h2 className="text-[16px] font-semibold text-[var(--color-text)]">{C.build.heading}</h2>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <div>
          <label htmlFor="build-company" className="text-[15px] text-[var(--color-text-dim)]">
            {C.build.company}
          </label>
          <input id="build-company" className="field mt-1.5 w-full" placeholder={C.build.companyPlaceholder} value={company} onChange={(e) => setCompany(e.target.value)} maxLength={200} required />
        </div>
        <div>
          <label htmlFor="build-url" className="text-[15px] text-[var(--color-text-dim)]">
            {C.build.url}
          </label>
          <input id="build-url" className="field mt-1.5 w-full" placeholder={C.build.urlPlaceholder} value={url} onChange={(e) => setUrl(e.target.value)} maxLength={500} inputMode="url" />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="build-links" className="text-[15px] text-[var(--color-text-dim)]">
            {C.build.links}
          </label>
          <textarea id="build-links" className="field mt-1.5 w-full" rows={3} placeholder={C.build.linksPlaceholder} value={links} onChange={(e) => setLinks(e.target.value)} maxLength={6000} />
        </div>
        <div className="md:col-span-2">
          <label htmlFor="build-brief" className="text-[15px] text-[var(--color-text-dim)]">
            {C.build.brief}
          </label>
          <textarea id="build-brief" className="field mt-1.5 w-full" rows={8} value={brief} onChange={(e) => setBrief(e.target.value)} maxLength={20000} aria-describedby="build-brief-hint" />
          <p id="build-brief-hint" className="mt-2 text-[15px] text-[var(--color-text-dim)]">
            {C.build.briefHint}
          </p>
        </div>
        <div className="flex flex-col gap-3 md:col-span-2 md:flex-row md:items-center md:justify-between">
          <p className="text-[15px] text-[var(--color-text-dim)] md:max-w-[60ch]">{C.build.hint}</p>
          <button type="submit" className="btn btn-primary shrink-0" disabled={pending || !company.trim() || !(url.trim() || links.trim() || brief.trim())}>
            {C.build.submit}
          </button>
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[15px] text-[var(--color-hot)]">
          {error}
        </p>
      )}
      {queued && (
        <p role="status" className="mt-3 text-[15px] text-[var(--color-success)]">
          {C.build.queued}
        </p>
      )}
    </form>
  );
}

function AddSite() {
  const [company, setCompany] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const result = await addSiteAction({ company, source });
      if (!result.ok) return setError(result.error);
      setCompany("");
      setSource("");
    });
  }

  return (
    <form onSubmit={submit} className="card mt-6 px-4 py-5 sm:px-6">
      <h2 className="text-[16px] font-semibold text-[var(--color-text)]">{C.add.heading}</h2>
      <div className="mt-4 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto] md:items-start">
        <div>
          <label htmlFor="site-company" className="text-[15px] text-[var(--color-text-dim)]">
            {C.add.company}
          </label>
          <input id="site-company" className="field mt-1.5 w-full" placeholder={C.add.companyPlaceholder} value={company} onChange={(e) => setCompany(e.target.value)} maxLength={200} required />
        </div>
        <div>
          <label htmlFor="site-source" className="text-[15px] text-[var(--color-text-dim)]">
            {C.add.source}
          </label>
          <input id="site-source" className="field mt-1.5 w-full" placeholder={C.add.sourcePlaceholder} value={source} onChange={(e) => setSource(e.target.value)} maxLength={500} inputMode="url" aria-describedby="site-source-hint" required />
          <p id="site-source-hint" className="mt-2 text-[15px] text-[var(--color-text-dim)]">
            {C.add.sourceHint}
          </p>
        </div>
        <button type="submit" className="btn btn-secondary md:mt-[1.85rem]" disabled={pending || !company.trim() || !source.trim()}>
          {C.add.submit}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[15px] text-[var(--color-hot)]">
          {error}
        </p>
      )}
    </form>
  );
}

export default function SitesClient({ sites }: { sites: SiteRow[] }) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function remove(id: string) {
    if (!window.confirm(C.removeConfirm)) return;
    setError(null);
    startTransition(async () => {
      const result = await removeSiteAction(id);
      if (!result.ok) setError(result.error);
    });
  }

  return (
    <>
      {sites.length === 0 ? (
        <div className="card px-6 py-12 text-center">
          <p className="font-display text-[15px] tracking-[0.04em] text-[var(--color-steel)] uppercase">{C.empty}</p>
          <p className="mt-2 text-[15px] text-[var(--color-text-muted)]">{C.emptyNote}</p>
        </div>
      ) : (
        <div className="card overflow-hidden px-4 sm:px-6">
          {error && (
            <p role="alert" className="pt-4 text-[15px] text-[var(--color-hot)]">
              {error}
            </p>
          )}
          <div className={`hidden border-b border-[var(--color-border)] py-3 text-sm text-[var(--color-text-dim)] ${GRID}`}>
            <span>{C.columns.company}</span>
            <span>{C.columns.kind}</span>
            <span>{C.columns.state}</span>
            <span>{C.columns.link}</span>
          </div>
          <ul>
            {sites.map((s) => (
              <li key={`${s.kind}-${s.id}`} className={`border-b border-[var(--color-border)] py-4 last:border-0 ${GRID}`}>
                <div className="min-w-0">
                  {s.leadId ? (
                    <Link href={`/admin/leads/${s.leadId}`} className="text-[16px] font-semibold text-[var(--color-text)] hover:underline" title={C.lead}>
                      {s.company}
                    </Link>
                  ) : (
                    <p className="text-[16px] font-semibold text-[var(--color-text)]">{s.company}</p>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 md:contents">
                  <span className="text-[15px] text-[var(--color-text-muted)]">{C.kind[s.kind]}</span>
                  <Status state={s.state} />
                </div>
                <div className="mt-3 min-w-0 md:mt-0">
                  {s.link ? (
                    <>
                      <p className="truncate text-[15px] text-[var(--color-text-muted)]">{s.link.replace(/^https?:\/\//, "")}</p>
                      {!canSend(s.state) && <p className="mt-2 text-[15px] text-[var(--color-text-dim)]">{C.approveFirst}</p>}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        {canSend(s.state) && <CopyLink link={s.link} />}
                        <a href={s.link} target="_blank" rel="noreferrer" className="btn btn-sm btn-secondary max-md:min-h-11">
                          {C.open}
                        </a>
                        {!canSend(s.state) && s.leadId && (
                          <Link href={`/admin/leads/${s.leadId}`} className="btn btn-sm btn-secondary max-md:min-h-11">
                            {C.review}
                          </Link>
                        )}
                        {s.kind === "hand" && <RemoveButton onClick={() => remove(s.id)} disabled={pending} />}
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-[15px] text-[var(--color-text-dim)]">{s.state === "building" ? C.buildingNote : s.state === "failed" ? C.failedNote : C.noLink}</p>
                      {s.kind === "generator" && s.leadId && (
                        <Link href={`/admin/leads/${s.leadId}`} className="btn btn-sm btn-secondary max-md:min-h-11">
                          {C.lead}
                        </Link>
                      )}
                      {s.kind === "hand" && <RemoveButton onClick={() => remove(s.id)} disabled={pending} />}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      <BuildSite />
      <AddSite />
    </>
  );
}
