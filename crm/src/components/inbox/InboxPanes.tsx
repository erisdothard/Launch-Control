"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import ResizeHandle, { PanelToggle } from "@/components/ui/ResizeHandle";
import { saveLayout } from "@/lib/layout/client";
import { PANELS } from "@/lib/layout/prefs";

// The Inbox's three panes: folders, the list of conversations, and the one you are reading.
// The divider between the list and the reading pane drags; the folders fold away; "focus" gives
// the reading pane the whole page. All three are remembered (src/lib/layout). The panes
// themselves are rendered on the server and passed in, so dragging never re-renders them.

const READING_MIN = 380; // the reading pane never gets narrower than this
const RAIL = 32; // the strip a divider and its button sit in

interface InboxPanesProps {
  header: React.ReactNode;
  folders: React.ReactNode;
  list: React.ReactNode;
  reading: React.ReactNode;
  /** A conversation, a draft or a new email is open. */
  open: boolean;
  initialListWidth: number;
  initialFoldersHidden: boolean;
  initialFocused: boolean;
}

export default function InboxPanes({ header, folders, list, reading, open, initialListWidth, initialFoldersHidden, initialFocused }: InboxPanesProps) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initialListWidth);
  const [foldersHidden, setFoldersHidden] = useState(initialFoldersHidden);
  const [focusSaved, setFocusSaved] = useState(initialFocused);
  const [room, setRoom] = useState<number>(PANELS.inboxList.max);
  // With nothing open there is nothing to focus on; the list always shows then.
  const focused = focusSaved && open;

  // The list can't take so much that the reading pane is squeezed: its limit follows the page.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => {
      const foldersWidth = el.querySelector<HTMLElement>("[data-pane='folders']")?.offsetWidth ?? 0;
      setRoom(Math.max(PANELS.inboxList.min, el.clientWidth - foldersWidth - RAIL * 2 - READING_MIN));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [foldersHidden, focused]);

  const max = Math.min(PANELS.inboxList.max, room);
  const shown = Math.min(width, max);

  const onMove = useCallback((w: number) => root.current?.style.setProperty("--inbox-list-w", `${w}px`), []);
  const onCommit = useCallback((w: number) => {
    setWidth(w);
    saveLayout({ widths: { inboxList: w } });
  }, []);
  const onReset = useCallback(() => {
    onMove(PANELS.inboxList.def);
    setWidth(PANELS.inboxList.def);
    saveLayout({ widths: { inboxList: null } });
  }, [onMove]);

  function toggleFolders() {
    const next = !foldersHidden;
    setFoldersHidden(next);
    saveLayout({ collapsed: { inboxFolders: next } });
  }
  function toggleFocus() {
    const next = !focusSaved;
    setFocusSaved(next);
    saveLayout({ collapsed: { inboxList: next } });
  }

  return (
    <>
      <div className={open ? (focused ? "hidden" : "hidden lg:block") : undefined}>{header}</div>
      <div
        ref={root}
        data-folders={foldersHidden ? "closed" : "open"}
        style={{ "--inbox-list-w": `${shown}px` } as React.CSSProperties}
        className={`group/inbox flex flex-col lg:min-h-[560px] lg:flex-row ${focused ? "lg:h-[calc(100dvh-6.5rem)]" : "lg:h-[calc(100dvh-12.5rem)]"}`}
      >
        {!focused && (
          <>
            <aside id="inbox-folders" data-pane="folders" className={`hidden w-[188px] shrink-0 ${foldersHidden ? "" : "xl:block"}`}>
              {folders}
            </aside>
            <div className="pane-rail relative hidden w-8 shrink-0 xl:block">
              <PanelToggle
                expanded={!foldersHidden}
                onToggle={toggleFolders}
                controls="inbox-folders"
                label={foldersHidden ? "Show the folders" : "Hide the folders"}
                className="absolute top-2 left-1/2 z-10 h-7 w-7 -translate-x-1/2"
              />
            </div>
          </>
        )}

        <section
          id="inbox-list"
          aria-label="Conversations"
          className={`${open ? "hidden" : "flex"} ${focused ? "" : "lg:flex"} min-h-0 min-w-0 flex-col lg:w-[var(--inbox-list-w)] lg:shrink-0`}
        >
          {list}
        </section>

        <div className="pane-rail relative hidden w-8 shrink-0 lg:block">
          {!focused && (
            <ResizeHandle
              label="Width of the conversation list"
              controls="inbox-list"
              value={shown}
              min={PANELS.inboxList.min}
              max={max}
              onMove={onMove}
              onCommit={onCommit}
              onReset={onReset}
              className="absolute inset-0 w-auto"
            />
          )}
          {open && (
            <PanelToggle
              icon="focus"
              expanded={!focused}
              onToggle={toggleFocus}
              controls="inbox-list"
              label={focused ? "Show the list again" : "Focus on this conversation"}
              className="absolute top-2 left-1/2 z-10 h-7 w-7 -translate-x-1/2"
            />
          )}
        </div>

        <section aria-label="Reading pane" className={`${open ? "block" : "hidden lg:block"} card min-h-0 min-w-0 flex-1 overflow-y-auto`}>
          {reading}
        </section>
      </div>
    </>
  );
}
