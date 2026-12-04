"use client";

import { useCallback, useRef, useState } from "react";
import ResizeHandle from "./ResizeHandle";
import { saveLayout } from "@/lib/layout/client";
import { TABLES, dragColumn, tableDefaults, type TableKey } from "@/lib/layout/prefs";

// Adjustable columns for a list laid out on a CSS grid. The list's wrapper is marked `data-columns`
// and carries --col-1, --col-2, ... (one per fixed-width column in src/lib/layout/prefs.ts TABLES);
// its grid template reads them. A <ColumnHandle> in a column's header drags the divider on that
// column's left.

export interface ColumnWidths {
  table: TableKey;
  widths: number[];
  /** Spread onto the wrapper whose grid rows read the --col-n variables. */
  wrapper: { "data-columns": TableKey; style: React.CSSProperties };
  commit: (widths: number[] | null) => void;
}

const asVars = (widths: number[]) => Object.fromEntries(widths.map((px, i) => [`--col-${i + 1}`, `${px}px`]));

export function useColumnWidths(table: TableKey, initial: number[]): ColumnWidths {
  const [widths, setWidths] = useState(initial);
  const commit = useCallback(
    (next: number[] | null) => {
      setWidths(next ?? tableDefaults(table));
      saveLayout({ columns: { [table]: next } });
    },
    [table]
  );
  return { table, widths, commit, wrapper: { "data-columns": table, style: asVars(widths) as React.CSSProperties } };
}

interface ColumnHandleProps {
  columns: ColumnWidths;
  /** Which fixed-width column this header belongs to (0 is the first after the name). */
  index: number;
  /** The column's heading, for the handle's name: "Status". */
  name: string;
}

/** Place inside a `relative` header cell. Dragging moves the divider on that column's left edge. */
export default function ColumnHandle({ columns, index, name }: ColumnHandleProps) {
  const host = useRef<HTMLSpanElement>(null);
  const specs = TABLES[columns.table];
  const { widths, commit } = columns;
  const own = widths[index];
  // How far this column can go before it, or the column on its left, reaches a limit.
  const left = index > 0 ? { width: widths[index - 1], spec: specs[index - 1] } : null;
  const min = Math.max(specs[index].min, left ? own + left.width - left.spec.max : specs[index].min);
  const max = Math.min(specs[index].max, left ? own + left.width - left.spec.min : specs[index].max);

  // While dragging the widths go straight onto the wrapper, so the list doesn't re-render per move.
  const apply = useCallback((next: number[]) => {
    const wrapper = host.current?.closest<HTMLElement>("[data-columns]");
    for (const [name, value] of Object.entries(asVars(next))) wrapper?.style.setProperty(name, value);
  }, []);
  const next = useCallback((width: number) => dragColumn(widths, specs, index, own - width), [widths, specs, index, own]);
  const onMove = useCallback((width: number) => apply(next(width)), [apply, next]);
  const onCommit = useCallback((width: number) => commit(next(width)), [commit, next]);
  const onReset = useCallback(() => {
    apply(tableDefaults(columns.table));
    commit(null);
  }, [apply, commit, columns.table]);

  return (
    <span ref={host} className="contents">
      <ResizeHandle label={`Width of the ${name} column`} value={own} min={min} max={max} direction={-1} onMove={onMove} onCommit={onCommit} onReset={onReset} className="col-handle" />
    </span>
  );
}
