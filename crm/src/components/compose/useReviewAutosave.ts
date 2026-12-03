"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { editDraftEmailAction, type SavedEmail } from "@/app/(admin)/admin/campaigns/actions";

// The review page's autosave, after the Inbox's (components/inbox/useDraftAutosave.ts): each email
// saves a moment after typing stops, on its own timer, with a few retries. Save and Approve call
// flush() to save right away and wait for it. Leaving the page saves what is waiting.

export type SaveState = "idle" | "saving" | "saved" | "error" | "gone";

const WAIT_MS = 800;
const RETRY_MS = 3000;
const RETRIES = 3;

interface Edit {
  subject: string;
  body: string;
  /** Bumped on every keystroke, so an older save finishing never marks newer words as saved. */
  version: number;
  tries: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export function useReviewAutosave(
  campaignId: string,
  enabled: boolean,
  onSaved: (id: string, saved: SavedEmail, words: { subject: string; body: string }) => void
): {
  stateOf: (id: string) => SaveState;
  errorOf: (id: string) => string;
  queue: (id: string, edit: { subject: string; body: string }) => void;
  /** Saves now. True when the latest words are saved (or there was nothing to save). */
  flush: (id: string) => Promise<boolean>;
  /** Anything typed that isn't saved yet, or a save that failed. */
  unsaved: () => boolean;
} {
  const edits = useRef(new Map<string, Edit>());
  const [states, setStates] = useState<Record<string, SaveState>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const savedRef = useRef(onSaved);
  const retry = useRef<(id: string) => void>(() => undefined);
  const mark = useCallback((id: string, state: SaveState, error = "") => {
    setStates((prev) => ({ ...prev, [id]: state }));
    setErrors((prev) => ({ ...prev, [id]: error }));
  }, []);

  useEffect(() => {
    savedRef.current = onSaved;
  }, [onSaved]);

  // A save already on its way for the same words: a second flush (Approve right as the timer fires) waits for it.
  const inflight = useRef(new Map<string, { version: number; done: Promise<boolean> }>());

  const save = useCallback(
    async (id: string, edit: Edit): Promise<boolean> => {
      const { version, subject, body } = edit;
      mark(id, "saving");
      let result: Awaited<ReturnType<typeof editDraftEmailAction>>;
      try {
        result = await editDraftEmailAction(campaignId, id, subject, body);
      } catch {
        result = { ok: false, error: "Couldn't reach the CRM. Trying again." };
      }
      const latest = edits.current.get(id);
      // Typed again while this was saving: the newer save reports instead.
      if (!latest || latest.version !== version) return false;
      if (result.ok) {
        edits.current.delete(id);
        savedRef.current(id, result.saved, { subject, body });
        mark(id, "saved");
        return true;
      }
      if (result.gone) {
        edits.current.delete(id);
        mark(id, "gone", result.error);
        return false;
      }
      mark(id, "error", result.error);
      if (latest.tries < RETRIES) {
        latest.tries += 1;
        latest.timer = setTimeout(() => retry.current(id), RETRY_MS * latest.tries);
      }
      return false;
    },
    [campaignId, mark]
  );

  const flush = useCallback(
    async (id: string): Promise<boolean> => {
      const edit = edits.current.get(id);
      if (!edit) return true;
      if (edit.timer) clearTimeout(edit.timer);
      edit.timer = null;
      const running = inflight.current.get(id);
      if (running && running.version === edit.version) return running.done;
      const done = save(id, edit);
      inflight.current.set(id, { version: edit.version, done });
      try {
        return await done;
      } finally {
        if (inflight.current.get(id)?.done === done) inflight.current.delete(id);
      }
    },
    [save]
  );

  useEffect(() => {
    retry.current = (id) => void flush(id);
  }, [flush]);

  const queue = useCallback(
    (id: string, edit: { subject: string; body: string }) => {
      if (!enabled) return;
      const prev = edits.current.get(id);
      if (prev?.timer) clearTimeout(prev.timer);
      edits.current.set(id, { ...edit, version: (prev?.version ?? 0) + 1, tries: 0, timer: setTimeout(() => void flush(id), WAIT_MS) });
      mark(id, "saving");
    },
    [enabled, flush, mark]
  );

  // Leaving before the pause (another screen, a refresh, closing or backgrounding the tab): save now.
  useEffect(() => {
    const waiting = edits.current;
    const flushAll = () => {
      for (const id of [...waiting.keys()]) void flush(id);
    };
    const onHide = () => document.visibilityState === "hidden" && flushAll();
    window.addEventListener("pagehide", flushAll);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flushAll);
      document.removeEventListener("visibilitychange", onHide);
      flushAll();
    };
  }, [flush]);

  const stateOf = useCallback((id: string) => states[id] ?? "idle", [states]);
  const errorOf = useCallback((id: string) => errors[id] ?? "", [errors]);
  const unsaved = useCallback(() => edits.current.size > 0, []);
  return { stateOf, errorOf, queue, flush, unsaved };
}

/**
 * Asks before leaving while `pending()` says something isn't saved: closing or reloading the tab,
 * and links inside the CRM (the App Router has no navigation guard of its own).
 */
export function useLeaveGuard(pending: () => boolean, question: string) {
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!pending()) return;
      e.preventDefault();
      e.returnValue = "";
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.origin !== window.location.origin) return;
      if (a.pathname === window.location.pathname && a.search === window.location.search) return;
      if (pending() && !window.confirm(question)) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [pending, question]);
}
