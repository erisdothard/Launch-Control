"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// A row of tabs or chips that can be wider than its space. Instead of cutting the last label off
// mid-word, the row fades out at whichever end has more, and on a pointer a small round arrow sits
// there to bring the rest into view. Swiping and the keyboard work as before (it is still one
// scrolling row; nothing is hidden from the tab order).

interface ScrollStripProps extends React.HTMLAttributes<HTMLElement> {
  /** `nav` for a set of links, `div` for anything else. */
  as?: "nav" | "div";
  /** Classes for the scrolling row itself (its flex, gap and border). */
  className?: string;
  children: React.ReactNode;
}

function Arrow({ side, onClick }: { side: "start" | "end"; onClick: () => void }) {
  return (
    <button
      type="button"
      // The row scrolls by touch and by tabbing through it; the arrow is a pointer convenience.
      tabIndex={-1}
      aria-hidden="true"
      onClick={onClick}
      className={`btn-icon absolute top-1/2 z-10 hidden h-7 w-7 -translate-y-1/2 shell:grid ${side === "end" ? "right-0" : "left-0"}`}
    >
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={side === "end" ? "rotate-180" : ""}>
        <path d="M8.5 3L4.5 7l4 4" />
      </svg>
    </button>
  );
}

export default function ScrollStrip({ as: Tag = "div", className = "", children, ...rest }: ScrollStripProps) {
  const row = useRef<HTMLElement>(null);
  const [more, setMore] = useState({ start: false, end: false });

  const measure = useCallback(() => {
    const el = row.current;
    if (!el) return;
    const start = el.scrollLeft > 2;
    const end = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setMore((was) => (was.start === start && was.end === end ? was : { start, end }));
  }, []);

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    measure();
    // The tab you are on is brought into view, so the selected one is never the one that is cut off.
    el.querySelector<HTMLElement>("[aria-current='page'], [aria-selected='true'], [aria-checked='true']")?.scrollIntoView({ block: "nearest", inline: "nearest" });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    el.addEventListener("scroll", measure, { passive: true });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", measure);
    };
  }, [measure]);

  const nudge = (direction: 1 | -1) => row.current?.scrollBy({ left: direction * row.current.clientWidth * 0.6, behavior: "smooth" });

  return (
    <div className="relative min-w-0">
      <Tag ref={row as React.RefObject<HTMLDivElement>} {...rest} data-more-start={more.start} data-more-end={more.end} className={`scroll-strip ${className}`}>
        {children}
      </Tag>
      {more.start && <Arrow side="start" onClick={() => nudge(-1)} />}
      {more.end && <Arrow side="end" onClick={() => nudge(1)} />}
    </div>
  );
}
