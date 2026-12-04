"use client";

import { useResizable, type ResizableOptions } from "./useResizable";

// The divider you drag between two panels (or two columns). A focusable separator: arrow keys move
// it, Shift moves it further, Home and End go to the limits, Enter or a double-click puts it back.
// Styles are .resize-handle in globals.css; it is hidden below the shell breakpoint.

interface ResizeHandleProps extends ResizableOptions {
  /** What dragging changes, for screen readers: "Width of the conversation list". */
  label: string;
  /** The id of the panel this divider resizes. */
  controls?: string;
  className?: string;
}

export default function ResizeHandle({ label, controls, className = "", ...options }: ResizeHandleProps) {
  const handlers = useResizable(options);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={options.min}
      aria-valuemax={options.max}
      aria-valuenow={Math.round(Math.min(options.max, Math.max(options.min, options.value)))}
      tabIndex={0}
      title="Drag to resize. Double-click to reset."
      className={`resize-handle ${className}`}
      {...handlers}
    />
  );
}

/** Expand or fold a panel. `expanded` is the state of the panel it controls. */
export function PanelToggle({
  expanded,
  onToggle,
  label,
  controls,
  icon = "chevron",
  className = "",
}: {
  expanded: boolean;
  onToggle: () => void;
  /** Says what pressing it does now: "Hide the folders". */
  label: string;
  controls?: string;
  /** chevron: fold a side panel away. focus: give this section the whole page. */
  icon?: "chevron" | "focus";
  className?: string;
}) {
  return (
    <button type="button" className={`btn-icon ${className}`} aria-label={label} title={label} aria-expanded={expanded} aria-controls={controls} onClick={onToggle}>
      {icon === "chevron" ? (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={expanded ? "" : "rotate-180"}>
          <path d="M8.5 3L4.5 7l4 4" />
        </svg>
      ) : expanded ? (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M8.5 1.5h4v4M5.5 12.5h-4v-4M12.5 1.5L8 6M1.5 12.5L6 8" />
        </svg>
      ) : (
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M12.5 5.5h-4v-4M1.5 8.5h4v4M8.5 5.5l4-4M5.5 8.5l-4 4" />
        </svg>
      )}
    </button>
  );
}
