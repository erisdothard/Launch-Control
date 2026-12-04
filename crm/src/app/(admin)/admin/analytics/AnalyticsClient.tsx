"use client";

import { useState, type KeyboardEvent } from "react";
import { LiveryRail } from "@/components/today/shared";
import { COLUMNS, DIMENSIONS, DIMENSION_ORDER, NOTES, PAGE, type Dimension, type FunnelKey } from "@/lib/analytics/definitions";
import { formatMoney, formatShare, type FunnelRow, type GroupRow, type GroupTable, type MoneyRow, type Report } from "@/lib/analytics/report";

// The Analytics board: one ranked list (the hero), the rates and money beside it, then the results
// grouped four ways. No tiles and no charts beyond the list's own bars (CONVENTIONS-v2). Every word
// comes from lib/analytics/definitions.ts.

interface AnalyticsClientProps {
  report: Report;
  initialBy: Dimension;
}

// Late steps are the ones that matter: yellow from the first sign of interest, green for customers.
const BAR: Record<FunnelKey, string> = {
  qualified: "var(--color-steel)",
  emails: "var(--color-steel)",
  interested: "var(--color-accent)",
  meetings: "var(--color-accent)",
  opportunities: "var(--color-accent)",
  proposals: "var(--color-accent)",
  customers: "var(--color-success)",
};

/* ---------- The ranked list ---------- */

function Funnel({ rows }: { rows: FunnelRow[] }) {
  const top = Math.max(1, ...rows.map((r) => r.value ?? 0));
  return (
    <section aria-labelledby="analytics-funnel" className="card relative overflow-hidden">
      <LiveryRail />
      <div className="px-6 pt-6 pb-2 sm:px-8">
        <h2 id="analytics-funnel" className="text-[20px] font-semibold text-[var(--color-text)]">
          {PAGE.funnelHeading}
        </h2>
        <p className="mt-1 text-[14px] text-[var(--color-text-dim)]">{PAGE.funnelLede}</p>
      </div>
      <ol className="px-6 pb-3 sm:px-8">
        {rows.map((row) => (
          <li key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-5 gap-y-2 border-t border-[var(--color-border)] py-4 first:border-t-0">
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-[var(--color-text)]">{row.label}</p>
              <p className="mt-0.5 max-w-[56ch] text-[14px] text-[var(--color-text-dim)]">{row.definition}</p>
            </div>
            <p
              className={
                row.value === null
                  ? "pt-0.5 text-right text-[15px] text-[var(--color-text-dim)]"
                  : "tabular text-right text-[26px] leading-none font-semibold text-[var(--color-text)]"
              }
            >
              {row.text}
            </p>
            {row.value !== null && (
              <span className="col-span-2 block h-2 overflow-hidden rounded-full bg-[var(--color-bg-secondary)]" aria-hidden="true">
                <span
                  className="block h-full rounded-full"
                  style={{
                    // Square-root scale so one customer still shows next to hundreds of emails.
                    width: row.value > 0 ? `${Math.max(2, Math.sqrt(row.value / top) * 100)}%` : "0%",
                    background: BAR[row.key],
                  }}
                />
              </span>
            )}
            {row.note && <p className="col-span-2 text-[14px] text-[var(--color-text-muted)]">{row.note}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ---------- Rates, value and cost ---------- */

function Money({ rows }: { rows: MoneyRow[] }) {
  return (
    <section aria-labelledby="analytics-money">
      <h2 id="analytics-money" className="mb-1 text-[20px] font-semibold text-[var(--color-text)]">
        {PAGE.moneyHeading}
      </h2>
      <dl>
        {rows.map((row) => (
          <div key={row.key} className="border-t border-[var(--color-border)] py-4 first:border-t-0">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-[15px] text-[var(--color-text-muted)]">{row.label}</dt>
              <dd className={row.known ? "tabular text-right text-[20px] font-semibold text-[var(--color-text)]" : "text-right text-[15px] text-[var(--color-text-dim)]"}>{row.text}</dd>
            </div>
            <p className="mt-1 text-[14px] text-[var(--color-text-dim)]">{row.definition}</p>
            {row.note && <p className="mt-1 text-[14px] text-[var(--color-warm)]">{row.note}</p>}
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ---------- Results by ---------- */

function Num({ value }: { value: number }) {
  return <span className={value > 0 ? "text-[var(--color-text)]" : "text-[var(--color-text-dim)]"}>{value.toLocaleString("en-US")}</span>;
}

function Positive({ row }: { row: GroupRow }) {
  const text = formatShare(row.positive, row.emailed);
  if (text === null) return <span className="text-[var(--color-text-dim)]">{PAGE.noEmails}</span>;
  return <span className={row.positive > 0 ? "text-[var(--color-text)]" : "text-[var(--color-text-dim)]"}>{text}</span>;
}

function Won({ value }: { value: number }) {
  if (value > 0) return <span className="text-[var(--color-success)]">{formatMoney(value)}</span>;
  return (
    <span className="text-[var(--color-text-dim)]">
      <span aria-hidden="true">–</span>
      <span className="sr-only">{PAGE.none}</span>
    </span>
  );
}

function Name({ row }: { row: GroupRow }) {
  return (
    <>
      <span className="block text-[15px] font-medium break-words text-[var(--color-text)]">{row.label}</span>
      {row.sub && <span className="block text-[14px] break-words text-[var(--color-text-dim)]">{row.sub}</span>}
    </>
  );
}

function ResultsTable({ table }: { table: GroupTable }) {
  const copy = DIMENSIONS[table.dimension];
  if (table.rows.length === 0) return <p className="px-6 py-6 text-[15px] text-[var(--color-text-muted)] sm:px-8">{copy.empty}</p>;
  const th = "px-3 py-3 text-right text-[14px] font-normal whitespace-nowrap text-[var(--color-text-dim)]";
  const td = "tabular px-3 py-3.5 text-right text-[15px] whitespace-nowrap";
  return (
    <>
      {/* Wide screens: a table. */}
      <table className="hidden w-full border-collapse md:table">
        <thead>
          <tr>
            <th scope="col" className="py-3 pr-3 pl-8 text-left text-[14px] font-normal text-[var(--color-text-dim)]">
              {copy.first}
            </th>
            <th scope="col" className={th}>{COLUMNS.emailed}</th>
            <th scope="col" className={th}>{COLUMNS.replied}</th>
            <th scope="col" className={th}>{COLUMNS.positive}</th>
            <th scope="col" className={th}>{COLUMNS.meetings}</th>
            <th scope="col" className={th}>{COLUMNS.deals}</th>
            <th scope="col" className={th}>{COLUMNS.customers}</th>
            <th scope="col" className={`${th} pr-8`}>{COLUMNS.won}</th>
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row) => (
            <tr key={row.key} className="border-t border-[var(--color-border)] transition-colors hover:bg-[var(--color-bg-hover)]">
              <th scope="row" className="max-w-[26rem] py-3.5 pr-3 pl-8 text-left align-top font-normal">
                <Name row={row} />
              </th>
              <td className={td}><Num value={row.emailed} /></td>
              <td className={td}><Num value={row.replied} /></td>
              <td className={td}><Positive row={row} /></td>
              <td className={td}><Num value={row.meetings} /></td>
              <td className={td}><Num value={row.deals} /></td>
              <td className={td}><Num value={row.customers} /></td>
              <td className={`${td} pr-8`}><Won value={row.wonValue} /></td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Phones: the same rows, each as a short list. */}
      <ul className="md:hidden">
        {table.rows.map((row) => (
          <li key={row.key} className="border-t border-[var(--color-border)] px-6 py-4">
            <Name row={row} />
            <dl className="tabular mt-2 grid grid-cols-1 gap-x-8 gap-y-1 text-[15px] min-[520px]:grid-cols-2">
              {(
                [
                  [COLUMNS.emailed, <Num key="e" value={row.emailed} />],
                  [COLUMNS.replied, <Num key="r" value={row.replied} />],
                  [COLUMNS.positive, <Positive key="p" row={row} />],
                  [COLUMNS.meetings, <Num key="m" value={row.meetings} />],
                  [COLUMNS.deals, <Num key="d" value={row.deals} />],
                  [COLUMNS.customers, <Num key="c" value={row.customers} />],
                  [COLUMNS.won, <Won key="w" value={row.wonValue} />],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3">
                  <dt className="text-[14px] text-[var(--color-text-dim)]">{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      {table.more > 0 && <p className="border-t border-[var(--color-border)] px-6 py-4 text-[14px] text-[var(--color-text-dim)] sm:px-8">{NOTES.moreRows(table.more)}</p>}
    </>
  );
}

function Results({ tables, initialBy }: { tables: GroupTable[]; initialBy: Dimension }) {
  const [by, setBy] = useState<Dimension>(initialBy);
  const table = tables.find((t) => t.dimension === by) ?? tables[0];

  function choose(next: Dimension) {
    setBy(next);
    // Keep the choice in the address so a reload or a shared link opens the same table.
    const url = new URL(window.location.href);
    url.searchParams.set("by", next);
    window.history.replaceState(null, "", url);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = DIMENSION_ORDER[(DIMENSION_ORDER.indexOf(by) + step + DIMENSION_ORDER.length) % DIMENSION_ORDER.length];
    choose(next);
    document.getElementById(`analytics-tab-${next}`)?.focus();
  }

  return (
    <section aria-labelledby="analytics-results" className="mt-12">
      <h2 id="analytics-results" className="text-[20px] font-semibold text-[var(--color-text)]">
        {PAGE.resultsHeading}
      </h2>
      <p className="mt-1 text-[14px] text-[var(--color-text-dim)]">{PAGE.resultsLede}</p>

      <div role="tablist" aria-label={PAGE.tabsLabel} onKeyDown={onKeyDown} className="mt-4 flex flex-wrap gap-2">
        {DIMENSION_ORDER.map((d) => {
          const selected = d === by;
          return (
            <button
              key={d}
              id={`analytics-tab-${d}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls="analytics-panel"
              tabIndex={selected ? 0 : -1}
              onClick={() => choose(d)}
              className={`min-h-[44px] rounded-[var(--radius-sm)] px-4 text-[15px] transition-colors ${
                selected
                  ? "bg-[var(--color-bg-card)] text-[var(--color-text)] shadow-[inset_0_0_0_1px_var(--color-border-bright)]"
                  : "text-[var(--color-text-muted)] hover:bg-[var(--color-bg-hover)] hover:text-[var(--color-text)]"
              }`}
            >
              {DIMENSIONS[d].label}
            </button>
          );
        })}
      </div>

      <div id="analytics-panel" role="tabpanel" aria-labelledby={`analytics-tab-${by}`} className="card mt-3 overflow-hidden">
        <p className="px-6 pt-5 pb-4 text-[14px] text-[var(--color-text-dim)] sm:px-8">{DIMENSIONS[by].definition}</p>
        <ResultsTable table={table} />
      </div>
    </section>
  );
}

export default function AnalyticsClient({ report, initialBy }: AnalyticsClientProps) {
  if (report.empty) {
    return (
      <p role="status" className="card px-6 py-6 text-[16px] text-[var(--color-text-muted)] sm:px-8">
        {PAGE.empty}
      </p>
    );
  }
  return (
    <>
      <div className="grid grid-cols-1 gap-x-11 gap-y-10 min-[1100px]:grid-cols-[minmax(0,1fr)_340px]">
        <Funnel rows={report.funnel} />
        <aside className="min-w-0 min-[1100px]:pt-6">
          <Money rows={report.money} />
        </aside>
      </div>
      <Results tables={report.tables} initialBy={initialBy} />
    </>
  );
}
