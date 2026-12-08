"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import LocalDate from "@/components/admin/LocalDate";
import { followUpState } from "@/lib/leads/followUp";
import { queueFollowUpAction, saveFollowUpAction } from "./actions";

// One follow-up per lead, written in turn down the list (Max, Dec 6). Each one saves a moment after
// typing stops, again every minute while anything is unsaved, and when you leave the box. Nothing
// goes out until "Send all". Enter only starts a new line; the Send all button is the only way to send.
// Send all queues them: the CRM sends them spread across the sending hours, within the address's
// daily limit, never all at once (Dec 7: 89 went out in two minutes).

export interface FollowUpRow {
  leadId: string;
  name: string;
  business: string;
  email: string;
  followUpOn: string | null;
  lastContactedAt: string | null;
  nextAction: string;
  draftId: string | null;
  subject: string;
  body: string;
  error: string | null;
  queuedAt: string | null;
}

type Status = "idle" | "saving" | "saved" | "error" | "gone" | "sending" | "queued" | "failed";

interface RowState {
  draftId: string | null;
  subject: string;
  body: string;
  status: Status;
  message: string;
  savedAt: number | null;
}

const TYPING_PAUSE_MS = 2000;
const EVERY_MINUTE_MS = 60_000;

function written(r: RowState): boolean {
  return r.body.trim().length > 0 && r.subject.trim().length > 0;
}

export default function FollowUpWriter({ rows, today, backHref }: { rows: FollowUpRow[]; today: string; backHref: string }) {
  const [state, setState] = useState<Record<string, RowState>>(() =>
    Object.fromEntries(
      rows.map((r) => [
        r.leadId,
        { draftId: r.draftId, subject: r.subject, body: r.body, status: r.queuedAt ? "queued" : r.error ? "failed" : "idle", message: r.error ?? "", savedAt: null } satisfies RowState,
      ])
    )
  );
  const live = useRef(state);
  // Words typed since the last save, by lead, with a version so an older save never marks newer words saved.
  const dirty = useRef(new Map<string, number>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const chains = useRef(new Map<string, Promise<boolean>>());
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  const [summary, setSummary] = useState("");

  const patch = useCallback((leadId: string, next: Partial<RowState>) => {
    setState((prev) => ({ ...prev, [leadId]: { ...prev[leadId], ...next } }));
    live.current = { ...live.current, [leadId]: { ...live.current[leadId], ...next } };
  }, []);

  // Saves one lead's words now, one save at a time per lead. True when what's on screen is saved.
  const save = useCallback(
    (leadId: string): Promise<boolean> => {
      const run = async (): Promise<boolean> => {
        const version = dirty.current.get(leadId);
        if (version === undefined) return true;
        const row = live.current[leadId];
        if (!row || row.status === "gone" || row.status === "queued") return true;
        // An empty box with nothing saved yet: nothing to keep.
        if (!row.draftId && !row.body.trim()) {
          dirty.current.delete(leadId);
          patch(leadId, { status: "idle", message: "" });
          return true;
        }
        patch(leadId, { status: "saving", message: "" });
        let result: Awaited<ReturnType<typeof saveFollowUpAction>>;
        try {
          result = await saveFollowUpAction(leadId, row.draftId, row.subject, row.body);
        } catch {
          result = { ok: false, error: "Couldn't reach the CRM. It will try again within a minute." };
        }
        if (result.ok) {
          const stillSame = dirty.current.get(leadId) === version;
          if (stillSame) dirty.current.delete(leadId);
          patch(leadId, { draftId: result.draftId, status: stillSame ? "saved" : "idle", message: "", savedAt: Date.now() });
          return stillSame;
        }
        if (result.gone) dirty.current.delete(leadId);
        patch(leadId, { status: result.gone ? "gone" : "error", message: result.error });
        return false;
      };
      const next = (chains.current.get(leadId) ?? Promise.resolve(true)).then(run, run);
      chains.current.set(leadId, next);
      return next;
    },
    [patch]
  );

  function type(leadId: string, edit: Partial<Pick<RowState, "subject" | "body">>) {
    dirty.current.set(leadId, (dirty.current.get(leadId) ?? 0) + 1);
    patch(leadId, { ...edit, status: "idle", message: "" });
    clearTimeout(timers.current.get(leadId));
    timers.current.set(leadId, setTimeout(() => void save(leadId), TYPING_PAUSE_MS));
  }

  // Every minute: anything still unsaved (a failed save included) is saved again.
  useEffect(() => {
    const every = setInterval(() => {
      for (const leadId of dirty.current.keys()) void save(leadId);
    }, EVERY_MINUTE_MS);
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current.size === 0) return;
      for (const leadId of dirty.current.keys()) void save(leadId);
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    const pending = timers.current;
    return () => {
      clearInterval(every);
      window.removeEventListener("beforeunload", warn);
      for (const t of pending.values()) clearTimeout(t);
    };
  }, [save]);

  // Two leads can share one address (a duplicate record). Send all sends that address once: the
  // first written one goes, the others are held and say so, so nobody gets two emails at once.
  const addr = (r: FollowUpRow) => r.email.trim().toLowerCase();
  const namesByAddress = new Map<string, string[]>();
  for (const r of rows) if (r.email) namesByAddress.set(addr(r), [...(namesByAddress.get(addr(r)) ?? []), r.name]);
  const seen = new Set<string>();
  const ready = rows.filter((r) => {
    const s = state[r.leadId];
    if (!s || !r.email || !written(s) || s.status === "queued" || s.status === "gone") return false;
    if (seen.has(addr(r))) return false;
    seen.add(addr(r));
    return true;
  });
  const readyIds = new Set(ready.map((r) => r.leadId));
  function sharedNote(r: FollowUpRow): string {
    const others = (namesByAddress.get(addr(r)) ?? []).filter((n) => n !== r.name);
    if (!r.email || others.length === 0) return "";
    const s = state[r.leadId];
    const held = s && written(s) && s.status !== "queued" && !readyIds.has(r.leadId);
    return held
      ? `Same address as ${others.join(", ")}, which gets the email. This one won't be sent.`
      : `Same address as ${others.join(", ")}. Only one email goes to ${r.email}.`;
  }

  async function sendAll() {
    setConfirming(false);
    setSending(true);
    setSummary("");
    let sent = 0;
    let failed = 0;
    for (const r of ready) {
      const leadId = r.leadId;
      clearTimeout(timers.current.get(leadId));
      dirty.current.set(leadId, (dirty.current.get(leadId) ?? 0) + 1);
      if (!(await save(leadId))) {
        failed += 1;
        continue;
      }
      const row = live.current[leadId];
      if (!row.draftId) continue;
      patch(leadId, { status: "sending", message: "" });
      let result: Awaited<ReturnType<typeof queueFollowUpAction>>;
      try {
        result = await queueFollowUpAction(row.draftId);
      } catch {
        result = { ok: false, error: "Couldn't reach the CRM. Not queued; its words are saved." };
      }
      if (result.ok) {
        sent += 1;
        patch(leadId, { status: "queued", message: "" });
      } else {
        failed += 1;
        patch(leadId, { status: "failed", message: result.error });
      }
    }
    setSending(false);
    setSummary(
      failed === 0
        ? `Queued ${sent} ${sent === 1 ? "follow-up" : "follow-ups"}. They go out a few at a time through the sending hours, within the address's daily limit.`
        : `Queued ${sent}. ${failed} weren't queued; the reason is on each one, and its words are still saved.`
    );
  }

  const unsavedCount = Object.values(state).filter((s) => s.status === "saving" || s.status === "error").length;

  return (
    <div className="pb-32">
      <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 text-[15px] text-[var(--color-text-muted)]">
        <Link href={backHref} className="btn-quiet">
          ← Back to Follow-ups
        </Link>
        <span>
          {rows.length} {rows.length === 1 ? "lead" : "leads"}. Write each one; it saves as you type. Nothing is sent until you press Send all; then they go out a few at a time through the day.
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="card px-5 py-14 text-center text-[16px] text-[var(--color-text-muted)]">No follow-ups are due.</div>
      ) : (
        <ol className="space-y-4">
          {rows.map((r, i) => {
            const s = state[r.leadId];
            const due = followUpState(r.followUpOn, today);
            const locked = s.status === "queued" || s.status === "gone" || s.status === "sending" || sending || !r.email;
            const subjectId = `fu-subject-${r.leadId}`;
            const bodyId = `fu-body-${r.leadId}`;
            return (
              <li key={r.leadId} className="card px-5 py-4 sm:px-6" aria-label={`Follow-up ${i + 1} of ${rows.length}: ${r.name}`}>
                <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <div className="min-w-0">
                    <Link href={`/admin/leads/${r.leadId}`} className="text-[17px] font-semibold text-[var(--color-text)] hover:underline">
                      {r.name}
                    </Link>
                    {r.business && <span className="ml-2 text-[15px] text-[var(--color-text-muted)]">{r.business}</span>}
                    <div className="text-[14px] text-[var(--color-text-dim)]">
                      {r.email || "No email address"}
                      {r.lastContactedAt && (
                        <>
                          {" · Last emailed "}
                          <LocalDate iso={r.lastContactedAt} options={{ month: "short", day: "numeric" }} />
                        </>
                      )}
                      {due && ` · ${due.label === "Due today" || due.label === "Overdue" ? due.label : `Due ${due.label}`}`}
                    </div>
                    {r.nextAction && <div className="mt-1 text-[14px] text-[var(--color-text-muted)]">{r.nextAction}</div>}
                    {sharedNote(r) && <div className="mt-1 text-[14px] font-medium text-[var(--color-warm)]">{sharedNote(r)}</div>}
                  </div>
                  <SaveNote status={s.status} message={s.message} savedAt={s.savedAt} hasEmail={!!r.email} />
                </div>
                <label htmlFor={subjectId} className="sr-only">
                  Subject for {r.name}
                </label>
                <input
                  id={subjectId}
                  className="field mb-2 font-semibold"
                  placeholder="Subject"
                  value={s.subject}
                  disabled={locked}
                  maxLength={1000}
                  onChange={(e) => type(r.leadId, { subject: e.target.value })}
                  onBlur={() => void save(r.leadId)}
                  // Enter never sends; in a one-line box it simply does nothing.
                  onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
                />
                <label htmlFor={bodyId} className="sr-only">
                  Follow-up to {r.name}
                </label>
                <textarea
                  id={bodyId}
                  className="field min-h-[140px] leading-[1.6] [field-sizing:content]"
                  placeholder={`Write to ${r.name}…`}
                  value={s.body}
                  disabled={locked}
                  rows={5}
                  maxLength={50_000}
                  onChange={(e) => type(r.leadId, { body: e.target.value })}
                  onBlur={() => void save(r.leadId)}
                />
              </li>
            );
          })}
        </ol>
      )}

      {rows.length > 0 && (
        <div
          role="region"
          aria-label="Send follow-ups"
          className="fixed inset-x-4 bottom-[84px] z-40 mx-auto flex max-w-2xl flex-wrap items-center gap-3 raised rounded-[var(--radius-lg)] px-4 py-3 sm:px-5 shell:bottom-6 shell:left-[calc(var(--nav-w)+2rem)]"
        >
          <div className="min-w-0 flex-1 text-[15px]" aria-live="polite">
            {summary ? (
              <span className="text-[var(--color-text)]">{summary}</span>
            ) : (
              <>
                <span className="font-semibold text-[var(--color-text)]">
                  {ready.length} of {rows.length} written
                </span>
                <span className="block text-[14px] text-[var(--color-text-dim)]">
                  {unsavedCount > 0 ? "Saving…" : "Each needs a subject and a message. The rest stay saved for later."}
                </span>
              </>
            )}
          </div>
          {confirming ? (
            <>
              <button type="button" className="btn btn-secondary" onClick={() => setConfirming(false)}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={() => void sendAll()}>
                Yes, queue {ready.length}
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" disabled={ready.length === 0 || sending} onClick={() => setConfirming(true)}>
              {sending ? "Queuing…" : `Send all (${ready.length})`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SaveNote({ status, message, savedAt, hasEmail }: { status: Status; message: string; savedAt: number | null; hasEmail: boolean }) {
  if (!hasEmail) return <span className="text-[14px] text-[var(--color-text-dim)]">Add an email on the lead page to write to them.</span>;
  const base = "shrink-0 text-[14px]";
  switch (status) {
    case "saving":
      return <span className={`${base} text-[var(--color-text-dim)]`}>Saving…</span>;
    case "saved":
      return (
        <span className={`${base} text-[var(--color-text-dim)]`}>
          Saved {savedAt ? new Date(savedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}
        </span>
      );
    case "sending":
      return <span className={`${base} text-[var(--color-text-dim)]`}>Queuing…</span>;
    case "queued":
      return <span className={`${base} font-medium text-[var(--color-text)]`}>Queued to send</span>;
    case "error":
    case "gone":
    case "failed":
      return <span className={`${base} max-w-xs text-[var(--color-hot)]`}>{message || "Not saved yet."}</span>;
    default:
      return null;
  }
}
