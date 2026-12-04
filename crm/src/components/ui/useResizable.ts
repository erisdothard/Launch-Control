"use client";

import { useCallback, useRef } from "react";

// Dragging a divider, by pointer or keyboard. The hook keeps no width of its own: it tells the
// caller where the divider is while it moves (`onMove`, for writing a CSS variable straight onto
// an element, so React doesn't re-render on every pointer event) and where it ended (`onCommit`,
// for state and saving). Works in "steps" of pixels so a panel width and a column divider share it.

const KEY_STEP = 16;
const KEY_STEP_BIG = 64;

export interface ResizableOptions {
  /** Where the divider is now, in the caller's own units (a panel's width, or 0 for a column divider). */
  value: number;
  min: number;
  max: number;
  /** +1 when dragging right makes the value larger, -1 when dragging left does. */
  direction?: 1 | -1;
  /** While dragging: the value under the pointer, already inside min and max. */
  onMove: (value: number) => void;
  /** The drag or key press ended here. */
  onCommit: (value: number) => void;
  /** Double-click, or Enter: put it back as designed. */
  onReset: () => void;
  /** Measured at the start of a drag when `value` is not the rendered size (a "fill the page" width). */
  measure?: () => number;
}

export interface ResizableHandlers {
  onPointerDown: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerMove: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerUp: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: React.PointerEvent<HTMLElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
  onDoubleClick: () => void;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function useResizable({ value, min, max, direction = 1, onMove, onCommit, onReset, measure }: ResizableOptions): ResizableHandlers {
  const drag = useRef<{ x: number; start: number; last: number } | null>(null);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const start = clamp(measure ? measure() : value, min, max);
      drag.current = { x: e.clientX, start, last: start };
      e.currentTarget.dataset.dragging = "true";
      document.documentElement.dataset.resizing = "true";
    },
    [value, min, max, measure]
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      const next = Math.round(clamp(d.start + (e.clientX - d.x) * direction, min, max));
      if (next === d.last) return;
      d.last = next;
      e.currentTarget.setAttribute("aria-valuenow", String(next));
      onMove(next);
    },
    [direction, min, max, onMove]
  );

  const end = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const d = drag.current;
      if (!d) return;
      drag.current = null;
      delete e.currentTarget.dataset.dragging;
      delete document.documentElement.dataset.resizing;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      // A click with no travel is not a resize; leave things exactly as they were.
      if (d.last !== d.start) onCommit(d.last);
    },
    [onCommit]
  );

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      const step = (e.shiftKey ? KEY_STEP_BIG : KEY_STEP) * direction;
      const from = clamp(measure ? measure() : value, min, max);
      let next: number;
      if (e.key === "ArrowRight") next = from + step;
      else if (e.key === "ArrowLeft") next = from - step;
      else if (e.key === "Home") next = min;
      else if (e.key === "End") next = max;
      else if (e.key === "Enter") {
        e.preventDefault();
        onReset();
        return;
      } else return;
      e.preventDefault();
      next = Math.round(clamp(next, min, max));
      onMove(next);
      onCommit(next);
    },
    [value, min, max, direction, measure, onMove, onCommit, onReset]
  );

  return { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end, onKeyDown, onDoubleClick: onReset };
}
