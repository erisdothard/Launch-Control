"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addCampaignSuppressionsAction, removeCampaignSuppressionAction } from "@/app/(admin)/admin/campaigns/actions";
import type { CampaignSuppression } from "@/lib/store/campaigns";
import Spinner from "@/components/ui/Spinner";

const KIND: Record<CampaignSuppression["kind"], string> = { email: "Email", domain: "Website", company: "Company" };

/**
 * One campaign's own leave-out list (Max's Nov 25 list, section 3: suppression lists are part of
 * what can change while a campaign is paused). It adds to the team-wide list, never replaces it.
 * The database's send gate reads it, so it holds for first emails and follow-ups alike, and Resume
 * re-checks everyone still queued against it.
 */
export default function CampaignLeaveOut({ id, entries, editable, demo }: { id: string; entries: CampaignSuppression[]; editable: boolean; demo: boolean }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const [pending, start] = useTransition();

  function add() {
    setMessage(null);
    if (demo) return setMessage({ text: "Demo mode: nothing changes.", bad: true });
    start(async () => {
      const result = await addCampaignSuppressionsAction(id, text);
      if (!result.ok) return setMessage({ text: result.error, bad: true });
      const skipped = result.unreadable.length ? ` Couldn't read: ${result.unreadable.slice(0, 3).join(", ")}.` : "";
      setMessage({ text: `${result.added === 0 ? "Already on the list." : result.added === 1 ? "Added one." : `Added ${result.added}.`}${skipped}`, bad: result.unreadable.length > 0 });
      setText("");
      router.refresh();
    });
  }

  function remove(entryId: string) {
    setMessage(null);
    if (demo) return setMessage({ text: "Demo mode: nothing changes.", bad: true });
    start(async () => {
      const result = await removeCampaignSuppressionAction(id, entryId);
      if (!result.ok) return setMessage({ text: result.error, bad: true });
      router.refresh();
    });
  }

  if (!editable && entries.length === 0) return null;

  return (
    <section aria-labelledby={`leave-out-${id}`} className="card p-5 sm:p-6">
      <h2 id={`leave-out-${id}`} className="text-[17px] font-semibold text-[var(--color-text)]">
        Leave out of this campaign
      </h2>
      <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">
        People and companies this campaign must not email, on top of the team&rsquo;s suppression list. Anyone queued who matches is taken off when it resumes or sends.
      </p>
      {entries.length > 0 && (
        <ul className="mt-3">
          {entries.map((e) => (
            <li key={e.id} className="flex items-center justify-between gap-3 border-t border-[var(--color-border)] py-2.5 first:border-0">
              <span className="min-w-0 truncate text-[15px] text-[var(--color-text)]">
                {e.label} <span className="text-[var(--color-text-dim)]">· {KIND[e.kind]}</span>
              </span>
              {editable && (
                <button type="button" className="btn-quiet shrink-0 text-[14.5px]" disabled={pending} onClick={() => remove(e.id)} aria-label={`Remove ${e.label}`}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable ? (
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
          <label htmlFor={`leave-out-input-${id}`} className="sr-only">
            Email addresses, websites or company names to leave out
          </label>
          <textarea
            id={`leave-out-input-${id}`}
            className="field min-h-[44px] flex-1"
            rows={1}
            placeholder="dana@acme.com, acme.com or Acme Racing. One a line, or separated by commas."
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="button" className="btn btn-secondary shrink-0" disabled={pending || !text.trim()} onClick={add}>
            {pending && <Spinner />}
            Leave out
          </button>
        </div>
      ) : (
        <p className="mt-3 text-[14px] text-[var(--color-text-dim)]">Pause the campaign to change this list.</p>
      )}
      {message && (
        <p role={message.bad ? "alert" : "status"} className={`mt-2 text-[15px] ${message.bad ? "text-[var(--color-hot)]" : "text-[var(--color-text-muted)]"}`}>
          {message.text}
        </p>
      )}
    </section>
  );
}
