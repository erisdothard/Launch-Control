"use client";

import { useState } from "react";
import type { ProposalSection } from "@/lib/proposals/schema";
import { CONCEPT_COPY, fill } from "@/lib/proposals/copy";
import { ToConfirm } from "./Chrome";

/** Rounds shown per series before "Show all": a long season shouldn't be the whole page. */
const FIRST = 5;

type Groups = Extract<ProposalSection, { kind: "schedule" }>["groups"];

/** One filter per series (or "All" when there are several), then a ruled list: date, venue, place, note. The date sits above the venue on a phone: a full date ("October 16-18, 2026") never fits a narrow column. */
export default function ScheduleTabs({ groups }: { groups: Groups }) {
  // Opens on the first series: two seasons side by side is a long scroll on a phone; "All" is one tap away.
  const [active, setActive] = useState<number | "all">(0);
  const [open, setOpen] = useState(false);
  const shown = active === "all" ? groups : [groups[active]];
  return (
    <div className="lc-on-ground">
      {groups.length > 1 && (
        <div role="group" aria-label={CONCEPT_COPY.schedule.filter} className="mb-8 flex flex-wrap gap-3 text-[var(--lc-steel)]">
          <button type="button" className="lc-chip shrink-0 whitespace-nowrap" aria-pressed={active === "all"} onClick={() => setActive("all")}>
            {CONCEPT_COPY.schedule.all}
          </button>
          {groups.map((g, i) => (
            <button key={g.label} type="button" className="lc-chip shrink-0 whitespace-nowrap" aria-pressed={active === i} onClick={() => setActive(i)}>
              {g.label}
            </button>
          ))}
        </div>
      )}
      <div className={`grid grid-cols-1 gap-12 ${shown.length > 1 ? "lg:grid-cols-2 lg:gap-10" : ""}`}>
        {shown.map((g) => (
          <div key={g.label} className="lc-reveal min-w-0">
            <h3 className="lc-title mb-2">{g.label}</h3>
            {g.note ? <p className="lc-caption mb-4 max-w-[60ch] text-[var(--lc-text)]/80">{g.note}</p> : null}
            <ol className="lc-rows m-0 mt-4 list-none border-t border-[var(--lc-border)] p-0">
              {(open ? g.events : g.events.slice(0, FIRST)).map((e) => (
                <li key={`${e.date}-${e.venue}`} className="lc-row grid grid-cols-1 gap-x-5 gap-y-1 border-b border-[var(--lc-border)] py-4 sm:grid-cols-[12rem_1fr]">
                  <span className="lc-label min-w-0 pt-0.5 text-[var(--lc-accent)]">{e.date}</span>
                  <span className="min-w-0">
                    <span className="block font-semibold leading-snug text-[var(--lc-text)]">{e.venue}</span>
                    {(e.place || e.note || e.confirm) && (
                      <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.95rem] text-[var(--lc-text)]/80">
                        {[e.place, e.note].filter(Boolean).join(" · ")}
                        {e.confirm ? <ToConfirm /> : null}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ol>
            {g.events.length > FIRST && (
              <button
                type="button"
                className="lc-link mt-4 cursor-pointer border-0 bg-transparent p-0 text-[var(--lc-text)]"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open ? CONCEPT_COPY.schedule.less : fill(CONCEPT_COPY.schedule.more, { count: String(g.events.length) })}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
