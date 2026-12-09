"use client";

import LocalDate from "@/components/admin/LocalDate";
import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import StatusBadge, { statusLabel } from "@/components/admin/StatusBadge";
import { LEAD_STATUSES, type Lead, type LeadGenRun } from "@/lib/store/types";
import { readSignals, scoreBand } from "@/lib/leadgen/factors";
import { FactorBars, SignalChips } from "@/components/admin/ProspectInsights";
import type { LeadGenFilters } from "./filters";
import { blockProspectAction, markProspectNotAFitAction } from "./actions";
import FindLeadsPanel from "./FindLeadsPanel";
import ContactFilterChips from "@/components/admin/ContactFilterChips";

const MIN_SCORE_OPTIONS = [
  { value: 0, label: "All" },
  { value: 50, label: "50+" },
  { value: 65, label: "65+" },
  { value: 80, label: "80+" },
];

const selectClass = "field !w-auto min-w-0 sm:min-w-44";

function formatDate(iso: string) {
  return <LocalDate iso={iso} options={{ month: "short", day: "numeric", year: "numeric" }} />;
}

function hostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

// Only http(s) links from scraped data are rendered as hrefs.
function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const RUN_STATUS_TEXT: Record<LeadGenRun["status"], { label: string; className: string }> = {
  completed: { label: "Finished", className: "text-[var(--color-success)]" },
  failed: { label: "Stopped with an error", className: "text-[var(--color-hot)]" },
  cancelled: { label: "Cancelled", className: "text-[var(--color-text-dim)]" },
  queued: { label: "Waiting", className: "text-[var(--color-warm)]" },
  running: { label: "Running", className: "text-[var(--color-warm)]" },
};

// The last finished search, as one plain sentence; the one in progress is shown by FindLeadsPanel.
function RunStrip({ runs }: { runs: LeadGenRun[] }) {
  const latest = runs.find((r) => r.status !== "queued" && r.status !== "running");
  if (!latest) return null;
  const status = RUN_STATUS_TEXT[latest.status];

  return (
    <div className="mb-8 -mt-3 flex flex-col gap-1 text-sm text-[var(--color-text-muted)] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-2">
      <span>
        Last search {formatDate(latest.startedAt)}: <span className={`font-medium ${status.className}`}>{status.label}</span>.
      </span>
      <span className="tabular">
        Found <b className="font-medium text-[var(--color-text)]">{latest.found}</b>, checked{" "}
        <b className="font-medium text-[var(--color-text)]">{latest.enriched}</b>, kept <b className="font-medium text-[var(--color-text)]">{latest.kept}</b>{" "}
        and left out <b className="font-medium text-[var(--color-text)]">{latest.excluded}</b>.
      </span>
      {latest.error && (
        <span className="line-clamp-2 break-all text-[var(--color-hot)] sm:basis-full" title={latest.error}>
          {latest.error}
        </span>
      )}
    </div>
  );
}

// Score as a figure, not a coloured tile. Only "Hot" carries colour (yellow = act now).
function ScoreFigure({ score }: { score: number | null }) {
  const band = scoreBand(score);
  return (
    <div className="w-14 shrink-0 text-right">
      <p className="text-[26px] leading-none font-light tracking-[-0.02em] text-[var(--color-steel)] tabular">{score ?? "–"}</p>
      <p className={`mt-1.5 text-sm ${band?.label === "Hot" ? "font-medium text-[var(--color-accent)]" : "text-[var(--color-text-dim)]"}`}>
        {band?.label ?? "No score"}
      </p>
    </div>
  );
}

// Quick answers for "why not a fit": the words lead gen's qualifier will read back.
const REJECT_REASONS = ["Too big / already established", "Too small to benefit", "Wrong kind of business", "Contact isn't a decision-maker", "We already know them"];

const DM_WORDS: Record<string, string> = { yes: "Decision-maker", no: "Not a decision-maker", unclear: "Decision-maker unclear" };
const SIZE_WORDS: Record<string, string> = { right_size: "Right size", too_small: "Too small", too_big: "Too established", unclear: "Size unclear" };

function text(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function record(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

// Max's four separate scores (leads.qualification.scores, dealer profile), in his order.
const SCORE_LABELS: [string, string][] = [
  ["ability_to_pay", "Ability to pay"],
  ["sales_process_fit", "Sales-process fit"],
  ["launch_control_fit_today", "Launch Control fit today"],
  ["decision_maker_access", "Decision-maker access"],
];

// Confirmed facts with their source page, kept apart from the AI's assessment (leads.qualification).
function EvidenceAndScores({ q }: { q: Record<string, unknown> }) {
  const scores = record(q.scores);
  const facts = (Array.isArray(q.confirmed_facts) ? q.confirmed_facts : [])
    .map((f) => record(f))
    .map((f) => ({ fact: text(f?.fact), href: safeHref(text(f?.source_url) || null) }))
    .filter((f) => f.fact);
  const assessment = text(q.assessment);
  const systems = text(q.existing_systems);
  if (!scores && facts.length === 0 && !assessment && !systems) return null;
  return (
    <div className="mt-4 space-y-3 text-sm">
      {scores && (
        <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
          {SCORE_LABELS.map(([key, label]) => {
            const s = record(scores[key]);
            const n = typeof s?.score === "number" ? s.score : null;
            return (
              <div key={key}>
                <dt className="text-[var(--color-text-dim)]">
                  {label}
                  {n != null && <span className="ml-2 tabular text-[var(--color-steel)]">{n}/5</span>}
                </dt>
                {text(s?.why) && <dd className="text-[var(--color-text-muted)]">{text(s?.why)}</dd>}
              </div>
            );
          })}
        </dl>
      )}
      {facts.length > 0 && (
        <div>
          <p className="text-[var(--color-text-dim)]">Confirmed facts</p>
          <ul className="mt-1 space-y-1 text-[var(--color-text-muted)]">
            {facts.map((f, i) => (
              <li key={i}>
                {f.fact}
                {f.href && (
                  <a href={f.href} target="_blank" rel="noopener noreferrer" className="ml-2 text-[var(--color-steel)] underline">
                    source
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {assessment && (
        <div>
          <p className="text-[var(--color-text-dim)]">AI assessment</p>
          <p className="text-[var(--color-text-muted)]">{assessment}</p>
        </div>
      )}
      {systems && (
        <div>
          <p className="text-[var(--color-text-dim)]">Existing sales systems</p>
          <p className="text-[var(--color-text-muted)]">{systems}</p>
        </div>
      )}
    </div>
  );
}

// The qualifier's reasons (leads.qualification), as Max listed them.
function WhyThisLead({ lead }: { lead: Lead }) {
  const p = lead.prospect;
  const q = p?.qualification;
  if (!p?.whyLead && !q) return null;
  const dm = q && typeof q.decision_maker === "object" && q.decision_maker !== null ? (q.decision_maker as Record<string, unknown>) : null;
  const rows = [
    { label: "Size and maturity", value: text(q?.size_maturity), tag: SIZE_WORDS[text(q?.size_fit)] },
    { label: "Business model", value: text(q?.business_model) },
    { label: "Sells", value: text(q?.offerings) },
    { label: "Likely need", value: text(q?.likely_needs) },
    {
      label: "Contact",
      value: [text(dm?.name), text(dm?.title)].filter(Boolean).join(", ") + (text(dm?.why) ? ` (${text(dm?.why)})` : ""),
      tag: DM_WORDS[text(dm?.is_decision_maker)],
    },
    { label: "Past contact", value: text(q?.prior_contact) || (q ? "None found" : "") },
    { label: "Looks like a lead you rejected", value: text(q?.resembles_rejection) },
  ].filter((r) => r.value || r.tag);
  return (
    <div className="well px-5 py-4">
      <p className="text-sm text-[var(--color-text-dim)]">
        Why the AI picked this{p.fitScore != null ? ` · fit ${p.fitScore}` : ""}
        {p.fitSegment ? ` · ${p.fitSegment}` : ""}
      </p>
      {p.whyLead && <p className="mt-1 text-base leading-relaxed text-[var(--color-text)]">{p.whyLead}</p>}
      {rows.length > 0 && (
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {rows.map((r) => (
            <div key={r.label}>
              <dt className="text-[var(--color-text-dim)]">
                {r.label}
                {r.tag && <span className="ml-2 text-[var(--color-steel)]">{r.tag}</span>}
              </dt>
              {r.value && <dd className="text-[var(--color-text-muted)]">{r.value}</dd>}
            </div>
          ))}
        </dl>
      )}
      {q && <EvidenceAndScores q={q} />}
    </div>
  );
}

function ProspectRow({ lead, onNotAFit, onBlock, pending }: { lead: Lead; onNotAFit: (reason: string) => void; onBlock: () => void; pending: boolean }) {
  const [open, setOpen] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const p = lead.prospect;
  const location = [p?.city, p?.state].filter(Boolean).join(", ");
  const website = safeHref(p?.website ?? null);
  const mapsUrl = safeHref(readSignals(p?.signals ?? null).mapsUrl);

  return (
    <li className="relative border-b border-[var(--color-border)] last:border-0">
      {(p?.score ?? 0) >= 80 && <span aria-hidden="true" className="absolute top-5 bottom-5 left-0 w-1 rounded-r-sm bg-[var(--color-accent)]" />}
      <div className="flex items-start gap-4 px-4 py-5 sm:gap-5 sm:px-6">
        <ScoreFigure score={p?.score ?? null} />

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="group min-w-0 flex-1 text-left"
        >
          <p className="truncate text-base font-semibold text-[var(--color-text)] group-hover:text-[var(--color-text-strong)]">{lead.businessName}</p>
          <p className="mt-0.5 truncate text-sm text-[var(--color-text-dim)]">
            {[p?.segment, location].filter(Boolean).join(" · ") || "Unclassified"}
          </p>
          {p?.fitScore != null && (
            <p className="mt-1 text-sm text-[var(--color-steel)] tabular">
              Fit {p.fitScore}
              {p.fitSegment ? ` · ${p.fitSegment}` : ""}
            </p>
          )}
          {(p?.whyLead || p?.scoreReason) && (
            <p className="mt-2 line-clamp-2 text-[15px] leading-relaxed text-[var(--color-text-muted)]">{p?.whyLead || p?.scoreReason}</p>
          )}
          <span className="mt-2.5 flex items-center justify-between sm:hidden">
            <StatusBadge status={lead.status} />
            <span className="text-sm text-[var(--color-text-dim)]">{open ? "Hide details" : "Details"}</span>
          </span>
        </button>

        <div className="hidden w-60 shrink-0 text-sm lg:block">
          <p className="truncate text-[15px] text-[var(--color-text)]">{p?.contactName || "No named contact"}</p>
          {p?.contactTitle && <p className="truncate text-[var(--color-text-dim)]">{p.contactTitle}</p>}
          <p className="mt-1 truncate text-[var(--color-text-muted)]">{lead.email || lead.phone || "No email or phone found"}</p>
        </div>

        <div className="hidden shrink-0 flex-col items-end gap-2 sm:flex">
          <StatusBadge status={lead.status} />
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-label={open ? "Hide details" : "Show details"}
            className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-text-dim)] duration-150 hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-text)]"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              className={`transition-transform duration-[var(--duration-fast)] ${open ? "rotate-180" : ""}`}
            >
              <path d="M4 6l4 4 4-4" />
            </svg>
          </button>
        </div>
      </div>

      {open && (
        <div className="space-y-5 px-4 pb-6 sm:pr-6 sm:pl-[100px]">
          <div className="grid gap-4 lg:hidden">
            <div className="text-[15px]">
              <p className="text-[var(--color-text)]">{p?.contactName || "No named contact"}</p>
              {p?.contactTitle && <p className="text-sm text-[var(--color-text-dim)]">{p.contactTitle}</p>}
            </div>
          </div>

          <WhyThisLead lead={lead} />

          {p?.outreachHook && (
            <div className="well px-5 py-4">
              <p className="text-sm text-[var(--color-text-dim)]">Opening angle</p>
              <p className="mt-1 text-base leading-relaxed text-[var(--color-text)]">{p.outreachHook}</p>
            </div>
          )}

          <div className="flex flex-wrap gap-x-6 gap-y-2 text-[15px]">
            {lead.email && (
              <a href={`mailto:${lead.email}`} className="text-[var(--color-text)] underline decoration-[var(--color-border-bright)] underline-offset-4 hover:decoration-[var(--color-steel)]">
                {lead.email}
              </a>
            )}
            {lead.phone && (
              <a href={`tel:${lead.phone}`} className="text-[var(--color-text-muted)] underline-offset-4 hover:text-[var(--color-text)] hover:underline">
                {lead.phone}
              </a>
            )}
            {website && (
              <a href={website} target="_blank" rel="noopener noreferrer" className="text-[var(--color-text-muted)] underline-offset-4 hover:text-[var(--color-text)] hover:underline">
                {hostname(website)} ↗
              </a>
            )}
            {mapsUrl && (
              <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="text-[var(--color-text-muted)] underline-offset-4 hover:text-[var(--color-text)] hover:underline">
                Google Maps ↗
              </a>
            )}
          </div>

          <SignalChips lead={lead} />
          <FactorBars lead={lead} />

          <div className="flex flex-wrap items-center gap-3">
            <Link href={`/admin/leads/${lead.id}`} className="btn btn-secondary btn-sm">
              Open lead
            </Link>
            <button type="button" disabled={pending || lead.status === "lost"} onClick={() => setRejecting((v) => !v)} aria-expanded={rejecting} className="btn-quiet text-[15px] disabled:opacity-50">
              Not a fit
            </button>
            <button type="button" disabled={pending} onClick={onBlock} title="Never email them and never find them again. Their emails stay." className="btn-quiet text-[15px] disabled:opacity-50">
              Block
            </button>
          </div>
          {rejecting && lead.status !== "lost" && (
            <div className="rounded-[var(--radius-sm)] bg-[var(--color-bg-secondary)] px-4 py-4">
              <label htmlFor={`reject-${lead.id}`} className="text-[15px] text-[var(--color-text)]">
                Why isn&rsquo;t it a fit? <span className="text-sm text-[var(--color-text-dim)]">Optional. Lead gen learns from this and stops picking leads like it.</span>
              </label>
              <div className="mt-3 flex flex-wrap gap-2">
                {REJECT_REASONS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={reason === r}
                    onClick={() => setReason(r)}
                    className={`min-h-9 rounded-[var(--radius-sm)] px-3 py-1.5 text-sm ${reason === r ? "bg-[var(--color-steel)] font-medium text-[var(--color-on-steel)]" : "bg-[var(--color-bg-card)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <input
                id={`reject-${lead.id}`}
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Or say it in your words"
                className="field mt-3"
              />
              <div className="mt-3 flex items-center gap-3">
                <button type="button" disabled={pending} onClick={() => onNotAFit(reason)} className="btn btn-secondary btn-sm">
                  Close as not a fit
                </button>
                <button type="button" onClick={() => setRejecting(false)} className="btn-quiet text-[15px]">
                  Keep it
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

interface LeadGenClientProps {
  prospects: Lead[];
  runs: LeadGenRun[];
  facets: { segments: string[]; states: string[] };
  filters: LeadGenFilters;
  lastBrief?: string | null;
}

export default function LeadGenClient({ prospects, runs, facets, filters, lastBrief = null }: LeadGenClientProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function pushParam(key: string, value: string | undefined) {
    const sp = new URLSearchParams(searchParams.toString());
    if (value) sp.set(key, value);
    else sp.delete(key);
    router.push(`${pathname}?${sp.toString()}`);
  }

  function handleNotAFit(id: string, reason: string) {
    change(id, (leadId) => markProspectNotAFitAction(leadId, reason));
  }

  function change(id: string, action: (id: string) => Promise<void>) {
    setPendingId(id);
    setError(null);
    startTransition(async () => {
      try {
        await action(id);
        router.refresh();
      } catch {
        setError("Couldn't update that lead. Try again.");
      } finally {
        setPendingId(null);
      }
    });
  }

  const hasFilters = Boolean(filters.segment || filters.state || filters.status || filters.minScore || searchParams.get("has"));
  const hot = prospects.filter((l) => (l.prospect?.score ?? 0) >= 80).length;
  const withContact = prospects.filter((l) => l.prospect?.contactName && (l.email || l.phone)).length;
  const exportHref = `/admin/lead-gen/export${searchParams.toString() ? `?${searchParams.toString()}` : ""}`;

  return (
    <div>
      <FindLeadsPanel active={runs.find((r) => r.status === "queued" || r.status === "running") ?? null} startOpen={prospects.length === 0 && !hasFilters} lastBrief={lastBrief} />
      <RunStrip runs={runs} />

      <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <select
            aria-label="Segment"
            value={filters.segment ?? ""}
            onChange={(e) => pushParam("segment", e.target.value || undefined)}
            className={selectClass}
          >
            <option value="">All segments</option>
            {facets.segments.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            aria-label="State"
            value={filters.state ?? ""}
            onChange={(e) => pushParam("state", e.target.value || undefined)}
            className={selectClass}
          >
            <option value="">All states</option>
            {facets.states.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            aria-label="Status"
            value={filters.status ?? ""}
            onChange={(e) => pushParam("status", e.target.value || undefined)}
            className={selectClass}
          >
            <option value="">Any status</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
          <div className="col-span-2 flex h-11 items-center rounded-[var(--radius-sm)] bg-[var(--color-bg-secondary)] p-1" role="group" aria-label="Minimum score">
            {MIN_SCORE_OPTIONS.map((opt) => {
              const active = (filters.minScore ?? 0) === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => pushParam("min", opt.value ? String(opt.value) : undefined)}
                  className={`h-full flex-1 rounded-[var(--radius-sm)] px-3 text-sm tabular duration-150 ${
                    active ? "bg-[var(--color-steel)] font-medium text-[var(--color-on-steel)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
        <a
          href={exportHref}
          className="btn btn-secondary shrink-0"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M8 2v8M5 7l3 3 3-3M3 13h10" />
          </svg>
          Export CSV
        </a>
      </div>

      <div className="mb-6">
        <ContactFilterChips />
      </div>

      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-[17px] font-semibold text-[var(--color-text)]">Best fit first</h2>
        <p className="text-sm text-[var(--color-text-muted)] tabular">
          <span className="font-medium text-[var(--color-text)]">{prospects.length}</span> prospects ·{" "}
          <span className="font-medium text-[var(--color-accent)]">{hot}</span> hot ·{" "}
          <span className="font-medium text-[var(--color-text)]">{withContact}</span> with a named contact
        </p>
      </div>
      {error && (
        <p role="alert" className="mb-3 text-sm text-[var(--color-hot)]">
          {error}
        </p>
      )}

      <ul className="card overflow-hidden">
        {prospects.map((lead) => (
          <ProspectRow
            key={lead.id}
            lead={lead}
            pending={pendingId === lead.id}
            onNotAFit={(reason) => handleNotAFit(lead.id, reason)}
            onBlock={() => change(lead.id, blockProspectAction)}
          />
        ))}
        {prospects.length === 0 && (
          <li className="px-6 py-12 text-base text-[var(--color-text-muted)]">No prospects match these filters. Clear one or two to see more.</li>
        )}
      </ul>
    </div>
  );
}
