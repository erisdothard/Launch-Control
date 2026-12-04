"use client";

// A draft campaign, read, edited, approved and sent on one screen (Max and Eris, 2026-11-16: "too
// much clicking"; Max, 2026-12-03: approve each email, send the approved ones, drafts that save).
// Every email shows in full exactly as the sender will render it. Edit opens it in place and saves
// a moment after typing stops (and on Save). Each email is approved on its own or in bulk; changing
// an approved email takes the approval off. Only approved emails are sent; the rest stay in a draft.
// The server refuses the send if the approved emails changed since this page read them.

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  approveDraftEmailsAction,
  draftEmailsAction,
  notAFitAction,
  removeDraftPersonAction,
  requestRewriteAction,
  sendApprovedAction,
  type SavedEmail,
} from "@/app/(admin)/admin/campaigns/actions";
import { renderRecipient, TEAM_TZ, type MergeValues } from "@/lib/email/merge";
import { nextSendStart, sendConfirmText, whenWords } from "@/lib/campaigns/review";
import type { CampaignRecipient } from "@/lib/store/campaigns";
import { DEFAULT_DAILY_LIMIT } from "./types";
import { Check } from "./ui";
import Spinner from "@/components/ui/Spinner";
import ResizeHandle, { PanelToggle } from "@/components/ui/ResizeHandle";
import { saveLayout } from "@/lib/layout/client";
import { PANELS } from "@/lib/layout/prefs";
import ReminderSelect, { DEFAULT_REMINDER, reminderDays, type ReminderValue } from "./ReminderSelect";
import { useLeaveGuard, useReviewAutosave, type SaveState } from "./useReviewAutosave";

interface ReviewListProps {
  campaignId: string;
  fromAddress: string | null;
  subject: string;
  body: string;
  dailyLimit: number;
  /** The most this mailbox sends a day across all campaigns; the pace choices stop here. */
  mailboxCap: number;
  /** Anything else that goes out with these emails, in plain words ("A follow-up after 4 days"). */
  extras: string[];
  /** Add the sending address's signature under each email. Off when the emails already end with one. */
  includeSignature: boolean;
  /** The signature as it goes out (plain text), empty when the address has none set. */
  signature: string;
  recipients: CampaignRecipient[];
  /** The Outreach Writer wrote this batch, so emails can go back to it for a rewrite. */
  agentDraft: boolean;
  /**
   * Things to check before approving, by recipient id, worked out from the saved words when the page
   * opened (lib/email/recipientCheck.ts): a number that isn't in our research, a greeting that doesn't
   * match the contact, an email that names another company on the list.
   */
  flags?: Record<string, string[]>;
  demo: boolean;
  /** How wide the emails run, as this person left it (the layout cookie). */
  measure: number;
  /** The page header and settings above the list were folded away. */
  focused: boolean;
}

interface Email {
  id: string;
  name: string;
  company: string;
  address: string;
  leadId: string | null;
  merge: MergeValues;
  /** The saved words, rendered as they go out. */
  subject: string;
  body: string;
  approved: boolean;
  rewriting: boolean;
  rewriteNote: string;
}

function toEmail(r: CampaignRecipient, subject: string, body: string): Email {
  return {
    id: r.id,
    name: r.merge.full_name || r.merge.company || r.email,
    company: r.merge.full_name && r.merge.company ? r.merge.company : "",
    address: r.email,
    leadId: r.leadId,
    merge: r.merge,
    ...renderRecipient(r, subject, body),
    approved: Boolean(r.approvedAt),
    rewriting: Boolean(r.redraftRequestedAt),
    rewriteNote: r.redraftNote ?? "",
  };
}

/** Pace choices up to the mailbox's own cap, always including the campaign's current pace. */
function paceOptions(cap: number, current: number): number[] {
  const steps = [10, 20, 30, 40, 50, 100].filter((n) => n <= cap);
  return [...new Set([...steps, Math.min(current, cap)])].sort((a, b) => a - b);
}

const plural = (n: number) => `${n} ${n === 1 ? "email" : "emails"}`;
const POLL_MS = 20_000;
const LEAVE_QUESTION = "Some changes haven't saved yet. Leave anyway?";

export default function ReviewList({ measure, focused, campaignId, fromAddress, subject, body, dailyLimit, mailboxCap, extras, includeSignature, signature: signatureText, recipients, agentDraft, flags = {}, demo }: ReviewListProps) {
  const router = useRouter();
  const [signature, setSignature] = useState(includeSignature);
  const shownSignature = signature ? signatureText : "";
  const [emails, setEmailsState] = useState<Email[]>(() => recipients.filter((r) => r.status === "pending").map((r) => toEmail(r, subject, body)));
  // The same list, current at once, for actions that run right after a save.
  const emailsRef = useRef(emails);
  const setEmails = useCallback((fn: (list: Email[]) => Email[]) => {
    emailsRef.current = fn(emailsRef.current);
    setEmailsState(emailsRef.current);
  }, []);
  const patch = useCallback((id: string, p: Partial<Email>) => setEmails((list) => list.map((e) => (e.id === id ? { ...e, ...p } : e))), [setEmails]);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const options = paceOptions(mailboxCap, dailyLimit);
  const [limit, setLimit] = useState(options.includes(dailyLimit) ? dailyLimit : Math.min(DEFAULT_DAILY_LIMIT, mailboxCap));
  const [confirming, setConfirming] = useState(false);
  /** When the first one would go, in words, worked out as the confirm opens. */
  const [startWords, setStartWords] = useState("");
  const [reminder, setReminder] = useState<ReminderValue>(DEFAULT_REMINDER);
  const [rewriteOpen, setRewriteOpen] = useState(false);
  const [rewriteNote, setRewriteNote] = useState("");
  const [rememberNote, setRememberNote] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState<{ text: string; href?: string; linkText?: string } | null>(null);
  const [busy, start] = useTransition();

  const onSaved = useCallback(
    (id: string, saved: SavedEmail) => {
      const e = emailsRef.current.find((x) => x.id === id);
      if (!e) return;
      patch(id, { ...renderRecipient({ subjectOverride: saved.subjectOverride, bodyOverride: saved.bodyOverride, merge: e.merge }, subject, body), approved: saved.approved });
    },
    [patch, subject, body]
  );
  const autosave = useReviewAutosave(campaignId, !demo, onSaved);
  useLeaveGuard(autosave.unsaved, LEAVE_QUESTION);

  const approved = emails.filter((e) => e.approved && !e.rewriting);
  const held = emails.length - approved.length;
  const rewritingIds = useMemo(() => emails.filter((e) => e.rewriting).map((e) => e.id), [emails]);
  const chosen = reminderDays(reminder);
  const selectable = emails.filter((e) => !e.rewriting);
  const picked = selectable.filter((e) => selected.has(e.id));

  // Emails sent back for a rewrite come back on the writer's next pass: check every so often.
  useEffect(() => {
    if (!rewritingIds.length || demo) return;
    const t = setInterval(async () => {
      const result = await draftEmailsAction(campaignId, rewritingIds).catch(() => null);
      if (!result?.ok) return;
      for (const fresh of result.emails) {
        if (!fresh.rewriting) patch(fresh.id, { subject: fresh.subject, body: fresh.body, approved: fresh.approved, rewriting: false, rewriteNote: "" });
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [rewritingIds, campaignId, demo, patch]);

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  /** Approve or unapprove: anything being typed is saved first, then approved as saved. */
  async function setApproval(ids: string[], approve: boolean): Promise<string> {
    if (demo) return "Demo: nothing is saved.";
    const ready: string[] = [];
    for (const id of ids) if (await autosave.flush(id)) ready.push(id);
    const shown = emailsRef.current.filter((e) => ready.includes(e.id) && !e.rewriting).map((e) => ({ id: e.id, subject: e.subject, body: e.body }));
    if (!shown.length) return ids.length ? "Those couldn't be saved yet, so they weren't approved." : "";
    const result = await approveDraftEmailsAction(campaignId, shown, approve);
    if (!result.ok) return result.error;
    for (const id of result.done) patch(id, { approved: approve });
    const refused = result.refused.length + (ids.length - ready.length);
    if (!refused) return "";
    const why = [...new Set(result.refused.map((r) => r.reason))].join(" ");
    return `${plural(refused)} not ${approve ? "approved" : "changed"}. ${why}`.trim();
  }

  /** Approve the ticked emails, or with `all` every email not yet approved (none being rewritten). */
  function approveMany(all: boolean) {
    setError("");
    setNotice(null);
    start(async () => {
      const ids = (all ? selectable : picked).filter((e) => !e.approved).map((e) => e.id);
      const problem = await setApproval(ids, true);
      if (problem) setError(problem);
      else setSelected(new Set());
    });
  }

  function rewriteSelected() {
    setError("");
    setNotice(null);
    if (demo) return setError("Demo: nothing is saved.");
    start(async () => {
      const ids = picked.map((e) => e.id);
      const remember = rememberNote && Boolean(rewriteNote.trim());
      const result = await requestRewriteAction(campaignId, ids, rewriteNote, remember);
      if (!result.ok) return setError(result.error);
      if (remember) setNotice(result.remembered ? { text: "Saved to Training: the writer will follow it on future emails.", href: "/admin/training#rule", linkText: "Open Training" } : { text: "The rewrite was asked for, but the note couldn't be saved to Training." });
      for (const id of result.requested) patch(id, { rewriting: true, approved: false, rewriteNote: rewriteNote.trim() });
      setSelected(new Set());
      setRewriteOpen(false);
      setRewriteNote("");
      setRememberNote(false);
      if (result.requested.length < ids.length) setError(`${plural(ids.length - result.requested.length)} couldn't be sent for a rewrite (already being rewritten or no longer on the list).`);
    });
  }

  function send() {
    setError("");
    if (demo) return setError("Demo: nothing is sent.");
    if (autosave.unsaved()) return setError("Some changes are still saving. Send again in a moment.");
    start(async () => {
      if (chosen === undefined) return setError("Pick when to be reminded to follow up, or No reminder.");
      const result = await sendApprovedAction(
        campaignId,
        limit,
        chosen,
        signature,
        approved.map((e) => ({ id: e.id, subject: e.subject, body: e.body }))
      );
      setConfirming(false);
      if (!result.ok) return setError(result.error);
      const left = result.skipped ? ` ${plural(result.skipped)} left out: ${result.skippedWhy.join("; ")}.` : "";
      if (result.held) {
        const sent = new Set(approved.map((e) => e.id));
        setEmails((list) => list.filter((e) => !sent.has(e.id)));
        setNotice({ text: `${plural(result.count)} queued to send.${left} The ${plural(result.held)} not approved stay here.`, href: `/admin/campaigns/${result.campaignId}` });
      }
      router.refresh();
    });
  }

  const n = emails.length;
  const allPicked = selectable.length > 0 && picked.length === selectable.length;

  // The emails' reading width drags from the right edge; "focus" folds the page's header and
  // settings away so the list has the whole screen. Both are remembered.
  const column = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(measure);
  const [focus, setFocus] = useState(focused);
  const moveWidth = useCallback((w: number) => column.current?.style.setProperty("--review-w", `${w}px`), []);
  const commitWidth = useCallback((w: number) => {
    setWidth(w);
    saveLayout({ widths: { reviewMeasure: w } });
  }, []);
  const resetWidth = useCallback(() => {
    moveWidth(PANELS.reviewMeasure.def);
    setWidth(PANELS.reviewMeasure.def);
    saveLayout({ widths: { reviewMeasure: null } });
  }, [moveWidth]);
  const measureWidth = useCallback(() => column.current?.offsetWidth ?? PANELS.reviewMeasure.def, []);
  function toggleFocus() {
    setFocus(!focus);
    saveLayout({ collapsed: { reviewSettings: !focus } });
  }

  // How the batch goes out: with the signature or not, and how many a day. One set of controls,
  // shown in the send bar on wide screens and in the page on phones, where the bar holds only Send.
  const sendOptions = (
    <>
    <label className="flex cursor-pointer items-center gap-2 text-[15px] text-[var(--color-text-muted)]">
      <input type="checkbox" checked={signature} onChange={(ev) => setSignature(ev.target.checked)} className="h-[18px] w-[18px] accent-[var(--color-accent)]" />
      Add my signature
    </label>
    <label className="flex items-center gap-2 text-[15px] text-[var(--color-text-muted)]">
      <span className="hidden sm:inline">Send</span>
      <select aria-label="How many a day" value={limit} onChange={(ev) => setLimit(Number(ev.target.value))} className="field !w-auto !min-h-[40px] !py-1.5">
        {options.map((d) => (
          <option key={d} value={d}>
            {d} a day{d === DEFAULT_DAILY_LIMIT ? " (safest)" : ""}
          </option>
        ))}
      </select>
    </label>
    </>
  );

  return (
    <div ref={column} data-review-focus={focus} style={{ "--review-w": `${width}px` } as React.CSSProperties} className="relative max-w-[min(100%,var(--review-w))]">
      {n > 0 && (
        // The strip runs the height of the list; the handle rides down it so it is always in reach.
        <div className="absolute top-0 -right-7 bottom-28 hidden w-5 lg:block">
        <ResizeHandle
          label="Width of the emails"
          value={width}
          min={PANELS.reviewMeasure.min}
          max={PANELS.reviewMeasure.max}
          measure={measureWidth}
          onMove={moveWidth}
          onCommit={commitWidth}
          onReset={resetWidth}
          className="sticky top-[34vh] h-44"
        />
        </div>
      )}
      {extras.length > 0 && n > 0 && (
        <p className="mb-4 text-[15px] text-[var(--color-text-muted)] group-has-[[data-review-focus=true]]/review:hidden">
          Also goes out: {extras.join(" · ")}.
        </p>
      )}
      {notice && (
        <p role="status" className="card mb-4 px-5 py-4 text-[16px] text-[var(--color-text)]">
          {notice.text}{" "}
          {notice.href && (
            <Link href={notice.href} className="btn-quiet">
              {notice.linkText ?? "See the campaign"}
            </Link>
          )}
        </p>
      )}
      {n === 0 ? (
        <p className="card px-6 py-10 text-center text-[16px] text-[var(--color-text-muted)]">Nobody left on this list. Delete it at the top.</p>
      ) : (
        <>
          {/* Selection and bulk actions */}
          <div className="card mb-4 flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3">
            <label className="flex cursor-pointer items-center gap-3 text-[15px] text-[var(--color-text-muted)]">
              <Check
                checked={allPicked}
                indeterminate={picked.length > 0}
                disabled={!selectable.length}
                label={allPicked ? "Select none" : "Select all"}
                onChange={(on) => setSelected(on ? new Set(selectable.map((e) => e.id)) : new Set())}
              />
              {picked.length ? `${picked.length} selected` : "Select all"}
            </label>
            {picked.length > 0 && (
              <button type="button" className="btn-quiet text-[15px]" onClick={() => setSelected(new Set())}>
                Select none
              </button>
            )}
            <span className="text-[15px] text-[var(--color-text-dim)]">
              {approved.length} of {n} approved
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <PanelToggle icon="focus" expanded={!focus} onToggle={toggleFocus} label={focus ? "Show the campaign settings again" : "Focus on the emails"} className="max-lg:hidden" />
              {picked.length > 0 ? (
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !picked.some((e) => !e.approved)} onClick={() => approveMany(false)}>
                  Approve selected
                </button>
              ) : (
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !selectable.some((e) => !e.approved)} onClick={() => approveMany(true)}>
                  Approve all
                </button>
              )}
              {agentDraft && (
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !picked.length} onClick={() => setRewriteOpen((o) => !o)}>
                  Rewrite selected
                </button>
              )}
            </div>
            {rewriteOpen && agentDraft && (
              <div className="flex w-full flex-wrap items-center gap-2">
                <input
                  aria-label="Note for the writer"
                  className="field min-w-0 flex-1"
                  maxLength={1000}
                  placeholder="Optional note for the writer, e.g. shorter, mention their HPDE days"
                  value={rewriteNote}
                  onChange={(e) => setRewriteNote(e.target.value)}
                />
                <label className="flex items-center gap-2 text-[15px] text-[var(--color-text-muted)]">
                  <input type="checkbox" checked={rememberNote} disabled={!rewriteNote.trim()} onChange={(e) => setRememberNote(e.target.checked)} />
                  Remember this for future emails
                </label>
                <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !picked.length} onClick={rewriteSelected}>
                  {busy && <Spinner />}
                  Send {plural(picked.length)} for a rewrite
                </button>
                <button type="button" className="btn-quiet text-[15px]" onClick={() => setRewriteOpen(false)}>
                  Cancel
                </button>
              </div>
            )}
          </div>

          <div className="card mb-4 flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-3 sm:hidden">{sendOptions}</div>

          <ul className="flex flex-col gap-4 pb-28">
            {emails.map((e) => (
              <EmailCard
                key={e.id}
                email={e}
                flags={flags[e.id] ?? []}
                signature={shownSignature}
                campaignId={campaignId}
                demo={demo}
                selected={selected.has(e.id)}
                onSelect={(on) => toggle(e.id, on)}
                saveState={autosave.stateOf(e.id)}
                saveError={autosave.errorOf(e.id)}
                onType={(words) => autosave.queue(e.id, words)}
                onSaveNow={() => autosave.flush(e.id)}
                onApprove={(approve) => setApproval([e.id], approve)}
                onRemoved={() => {
                  setEmails((list) => list.filter((x) => x.id !== e.id));
                  toggle(e.id, false);
                }}
              />
            ))}
          </ul>
        </>
      )}

      {n > 0 && (
        <div className="fixed inset-x-0 bottom-[68px] z-40 border-t border-[var(--color-border)] bg-[var(--color-bg-sidebar)] shadow-[var(--shadow-2)] shell:bottom-0 shell:left-[var(--nav-w)]">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-end gap-x-3 gap-y-2 px-4 py-2.5 sm:gap-y-3 sm:px-8 sm:py-4">
            {error && (
              <p role="alert" className="mr-auto text-[15px] text-[var(--color-hot)]">
                {error}
              </p>
            )}
            {confirming ? (
              <>
                <span className="text-[16px] text-[var(--color-text)]">
                  {sendConfirmText({ approved: approved.length, held, dailyLimit: limit, start: startWords })}
                  {` ${fromAddress ? `Sent from ${fromAddress}` : "Sent"} ${signature ? "with your signature." : "without a signature."}`}
                </span>
                <ReminderSelect value={reminder} onChange={setReminder} />
                <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setConfirming(false)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" disabled={busy || chosen === undefined} onClick={send}>
                  {busy && <Spinner />}
                  Yes, send
                </button>
              </>
            ) : (
              <>
                <div className="hidden items-center gap-3 sm:flex">{sendOptions}</div>
                <button
                  type="button"
                  className="btn btn-primary max-sm:flex-1"
                  disabled={!approved.length}
                  title={approved.length ? undefined : "Approve emails to send them"}
                  onClick={() => {
                    setError("");
                    const now = new Date();
                    setStartWords(whenWords(nextSendStart(now, TEAM_TZ), now, TEAM_TZ));
                    setConfirming(true);
                  }}
                >
                  Send {approved.length} approved
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const SAVE_LABEL: Record<SaveState, string> = { idle: "", saving: "Saving…", saved: "Saved", error: "Not saved yet", gone: "" };

interface EmailCardProps {
  email: Email;
  /** What to check before approving this one; empty when nothing stood out. */
  flags: string[];
  /** Added under the email when it goes out; empty when off. */
  signature: string;
  campaignId: string;
  demo: boolean;
  selected: boolean;
  onSelect: (on: boolean) => void;
  saveState: SaveState;
  saveError: string;
  onType: (words: { subject: string; body: string }) => void;
  onSaveNow: () => Promise<boolean>;
  /** Resolves with a problem sentence, or "" when done. */
  onApprove: (approve: boolean) => Promise<string>;
  onRemoved: () => void;
}

function EmailCard({ email, flags, signature, campaignId, demo, selected, onSelect, saveState, saveError, onType, onSaveNow, onApprove, onRemoved }: EmailCardProps) {
  const [editing, setEditing] = useState(false);
  const [subject, setSubject] = useState(email.subject);
  const [body, setBody] = useState(email.body);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const locked = email.rewriting;

  function type(next: { subject?: string; body?: string }) {
    const words = { subject: next.subject ?? subject, body: next.body ?? body };
    setSubject(words.subject);
    setBody(words.body);
    if (demo) return setError("Demo: nothing is saved.");
    onType(words);
  }

  function open() {
    setSubject(email.subject);
    setBody(email.body);
    setEditing(true);
  }

  function done() {
    setError("");
    start(async () => {
      if (await onSaveNow()) setEditing(false);
    });
  }

  function approve(on: boolean) {
    setError("");
    start(async () => {
      const problem = await onApprove(on);
      if (problem) setError(problem);
      else if (on) setEditing(false);
    });
  }

  function takeOff(notAFit: boolean) {
    // Not a fit asks why (optional): lead gen learns from the reasons so it stops picking leads like this.
    let reason = "";
    if (notAFit) {
      const answer = prompt(
        `${email.name} is not a fit? They come off this batch and the lead is closed, so nobody writes to them again.\n\nWhy? (optional: lead gen learns from this)`,
        "",
      );
      if (answer === null) return;
      reason = answer;
    } else if (!confirm(`Take ${email.name} off the list?`)) return;
    setError("");
    if (demo) return setError("Demo: nothing changes.");
    start(async () => {
      const result = notAFit ? await notAFitAction(campaignId, email.id, reason) : await removeDraftPersonAction(campaignId, email.id);
      if (result.ok) onRemoved();
      else setError(result.error);
    });
  }

  const status = saveState === "error" ? saveError || SAVE_LABEL.error : SAVE_LABEL[saveState];
  return (
    <li
      className={`card relative p-5 sm:p-6 ${email.approved ? "shadow-[inset_4px_0_0_var(--color-success)]" : ""} ${locked ? "opacity-80" : ""}`}
      aria-label={`${email.name}${email.approved ? ", approved" : ""}${locked ? ", being rewritten" : ""}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 items-start gap-3">
          <span className="pt-0.5">
            <Check checked={selected} disabled={locked} label={`Select ${email.name}`} onChange={onSelect} />
          </span>
          <div className="min-w-0">
            <div className="text-[17px] font-semibold text-[var(--color-text)]">
              {email.name}
              {email.company && <span className="font-normal text-[var(--color-text-dim)]"> · {email.company}</span>}
            </div>
            <div className="truncate text-[14.5px] text-[var(--color-text-dim)]">{email.address}</div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {email.approved && !locked && <span className="rounded-full bg-[var(--color-success)]/[0.14] px-3 py-1 text-[14px] font-semibold text-[var(--color-success)]">Approved</span>}
          {locked && <span className="rounded-full bg-[var(--color-bg-hover-strong)] px-3 py-1 text-[14px] text-[var(--color-text-muted)]">Being rewritten…</span>}
          {!locked && (
            <>
              {!editing && (
                <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={open}>
                  Edit
                </button>
              )}
              <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => approve(!email.approved)}>
                {pending && <Spinner />}
                {email.approved ? "Unapprove" : editing ? "Save and approve" : "Approve"}
              </button>
              <button type="button" className="btn-quiet px-2 text-[15px]" disabled={pending} onClick={() => takeOff(false)}>
                Remove
              </button>
              {email.leadId && (
                <button type="button" className="btn-quiet px-2 text-[15px]" disabled={pending} onClick={() => takeOff(true)}>
                  Not a fit
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {locked && (
        <p className="mt-3 text-[15px] text-[var(--color-text-muted)]">
          The writer is redoing this one{email.rewriteNote ? ` (your note: “${email.rewriteNote}”)` : ""}. It shows here when it&rsquo;s back, usually within the hour.
        </p>
      )}

      {flags.length > 0 && !locked && (
        <div className="well mt-3 px-4 py-3 shadow-[inset_3px_0_0_var(--color-warm)]">
          <div className="text-[14.5px] font-semibold text-[var(--color-text)]">Check before you approve</div>
          <ul className="mt-1 list-disc pl-5 text-[14.5px] leading-[1.5] text-[var(--color-text-muted)]">
            {flags.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p className="mt-1 text-[13.5px] text-[var(--color-text-dim)]">Checked against the words saved when this page opened. Reload after editing to check again.</p>
        </div>
      )}

      {editing && !locked ? (
        <div className="mt-4 flex flex-col gap-3">
          <input aria-label="Subject" value={subject} onChange={(e) => type({ subject: e.target.value })} className="field font-semibold" />
          <textarea aria-label="Email" value={body} onChange={(e) => type({ body: e.target.value })} rows={8} className="field leading-[1.6] [field-sizing:content] min-h-[220px]" />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={() => void onSaveNow()}>
              Save draft
            </button>
            <button type="button" className="btn-quiet text-[15px]" disabled={pending} onClick={done}>
              Done
            </button>
            <span role="status" className={`text-[14.5px] ${saveState === "error" || saveState === "gone" ? "text-[var(--color-hot)]" : "text-[var(--color-text-dim)]"}`}>
              {saveState === "gone" ? saveError : status}
            </span>
            {email.approved && <span className="text-[14.5px] text-[var(--color-text-dim)]">Changing it takes the approval off.</span>}
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <div className="text-[16px] font-semibold text-[var(--color-text)]">{email.subject}</div>
          <div className="mt-2 text-[16px] leading-[1.6] break-words whitespace-pre-wrap text-[var(--color-text-muted)]">{email.body}</div>
        </div>
      )}
      {signature && (
        <div className="mt-4 border-t border-[var(--color-border)] pt-3 text-[14.5px] leading-[1.55] whitespace-pre-wrap text-[var(--color-text-dim)]">
          {signature}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-3 text-[15px] text-[var(--color-hot)]">
          {error}
        </p>
      )}
    </li>
  );
}
