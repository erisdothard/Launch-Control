"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import LocalDate from "@/components/admin/LocalDate";
import { relabelReplyAction } from "@/app/(admin)/admin/inbox/actions";
import type { ReplyInfo } from "@/lib/store/messages";
import { isReplyCategory, REPLY_CATEGORIES, REPLY_LABELS, type ReplyCategory, type ReplyTone } from "@/lib/replyLabels";

// What their reply is, why, and what to do next, under the message (Inbox and the lead page). The
// pill is the picker: one click to change the label. A label is a suggestion a person checks; it
// never sends anything (Max's note on Explee: "marks replies as hot when they are not").

const TONE: Record<ReplyTone, { pill: string; dot: string }> = {
  steel: { pill: "bg-[var(--color-steel)]/[0.12] text-[var(--color-text)]", dot: "bg-[var(--color-steel)]" },
  neutral: { pill: "bg-[var(--color-bg-hover-strong)] text-[var(--color-text-muted)]", dot: "bg-[var(--color-text-dim)]" },
  closed: { pill: "bg-[var(--color-bg-hover)] text-[var(--color-text-dim)]", dot: "bg-[var(--color-text-dim)]" },
};

/** The label alone, read-only: the Inbox thread list. */
export function ReplyPill({ category }: { category: string | null | undefined }) {
  if (!isReplyCategory(category)) return null;
  const meta = REPLY_LABELS[category];
  const tone = TONE[meta.tone];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full py-0.5 pr-2.5 pl-2 text-[13px] leading-5 font-medium whitespace-nowrap ${tone.pill}`}>
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
      <span className="sr-only">Reply: </span>
      {meta.label}
    </span>
  );
}

export default function ReplyLabel({ messageId, leadId, reply, demo }: { messageId: string; leadId: string | null; reply: ReplyInfo; demo: boolean }) {
  const router = useRouter();
  const [picked, setPicked] = useState<ReplyCategory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  if (!isReplyCategory(reply.category)) return null;

  const current = picked ?? reply.category;
  const meta = REPLY_LABELS[current];
  const tone = TONE[meta.tone];
  const byPerson = Boolean(reply.classifiedBy && reply.classifiedBy !== "ai");
  const aiDiffers = byPerson && isReplyCategory(reply.aiCategory) && reply.aiCategory !== current;
  const changedHere = picked !== null && picked !== reply.category;

  function choose(value: string) {
    if (!isReplyCategory(value) || value === current) return;
    setError(null);
    setPicked(value);
    // The dev-only ?demo=1 inbox shows invented mail: the label changes on screen, nothing is saved.
    if (demo) return;
    startTransition(async () => {
      const result = await relabelReplyAction(messageId, value, leadId);
      if (!result.ok) {
        setPicked(null);
        setError(result.error);
        return;
      }
      router.refresh();
    });
  }

  return (
    <div className="well mt-4 px-4 py-3 sm:ml-14" aria-label="What this reply is">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <label className={`relative inline-flex items-center gap-2 rounded-full py-1 pr-2 pl-2.5 text-sm leading-none font-medium ${tone.pill} ${pending ? "opacity-70" : ""}`}>
          <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} />
          <span className="sr-only">Reply label, change it here: </span>
          <span aria-hidden="true">{meta.label}</span>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 5.5L7 9l3.5-3.5" />
          </svg>
          <select
            value={current}
            onChange={(e) => choose(e.target.value)}
            disabled={pending}
            aria-invalid={Boolean(error) || undefined}
            title="Change what this reply is"
            className="absolute inset-0 cursor-pointer appearance-none rounded-full opacity-0"
          >
            {REPLY_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {REPLY_LABELS[c].label}
              </option>
            ))}
          </select>
        </label>
        <span className="text-[14px] text-[var(--color-text-dim)]">
          {changedHere ? "Changed by you" : byPerson ? `Set by ${reply.classifiedBy}` : "Suggested by the AI. Change it if it's wrong."}
        </span>
      </div>
      {reply.reason && (
        <p className="mt-2 text-[15px] text-[var(--color-text-muted)]">
          {aiDiffers ? `The AI read it as ${REPLY_LABELS[reply.aiCategory as ReplyCategory].label.toLowerCase()}: ` : "Why: "}
          {reply.reason}
        </p>
      )}
      {!changedHere && reply.nextStep && (
        <p className="mt-1 text-[15px] text-[var(--color-text)]">
          Next step: {reply.nextStep}
          {reply.followUpOn && (
            <span className="text-[var(--color-text-muted)]">
              {" "}
              (<LocalDate iso={`${reply.followUpOn}T12:00:00`} options={{ month: "short", day: "numeric", year: "numeric" }} />)
            </span>
          )}
        </p>
      )}
      {changedHere && <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">{meta.effect}</p>}
      {error && <p className="mt-1 text-[15px] text-[var(--color-hot)]">{error}</p>}
    </div>
  );
}
