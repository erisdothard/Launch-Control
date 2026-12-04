"use client";

import { useCallback, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { updateCampaignSettingsAction } from "@/app/(admin)/admin/campaigns/actions";
import MergeEditor from "./MergeEditor";
import { FollowUpFields, type FollowUpDraft } from "./SendStep";
import { DEFAULT_DAILY_LIMIT, MAX_EXTRA_FOLLOW_UPS, MAX_PER_MINUTE, type FollowUpStep } from "./types";
import Spinner from "@/components/ui/Spinner";
import { useLeaveGuard } from "./useReviewAutosave";

export interface CampaignSettingsValue {
  accountId: string;
  dailyLimit: number;
  perMinute: number;
  includeSignature: boolean;
  subject: string;
  body: string;
  followUp: (FollowUpStep & { more: FollowUpStep[] }) | null;
  /** The most people this campaign emails; null for no maximum. Left out when the CRM can't store it yet. */
  maxLeads?: number | null;
  /** Instructions and the offer for the AI, on a batch it wrote. Left out on a campaign a person wrote. */
  agentNote?: string;
}

interface CampaignSettingsProps {
  id: string;
  status: string;
  value: CampaignSettingsValue;
  /** Addresses that can send now (active only). */
  accounts: { id: string; address: string }[];
  /** The most this mailbox sends a day. */
  mailboxCap: number;
  /** Queued emails that use the shared subject and message (no words of their own). */
  sharedUsers: number;
  /** Merge fields the recipients have, for the follow-up's field menu. */
  extraFields: string[];
  /** On a draft the review page's bar sets the pace and signature, so they aren't repeated here. */
  draft: boolean;
  demo: boolean;
}

const ROW = "grid gap-2 border-t border-[var(--color-border)] py-4 first:border-0 sm:grid-cols-[200px_minmax(0,1fr)] sm:items-start sm:gap-4";
const LABEL = "pt-2 text-[15px] text-[var(--color-text-muted)]";

function paceOptions(cap: number, current: number): number[] {
  return [...new Set([10, 20, 30, 40, 50, 100].filter((n) => n <= cap).concat(current))].sort((a, b) => a - b);
}

/**
 * Change a campaign that isn't sending (Max, 2026-12-03: "while paused we should be able to change
 * anything about it"). Opens from a button; Save writes everything at once, and the server refuses
 * if it started sending meanwhile. Changes apply to what is still to go out; Resume re-checks it all.
 */
export default function CampaignSettings({ id, status, value, accounts, mailboxCap, sharedUsers, extraFields, draft, demo }: CampaignSettingsProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(value);
  const startFu = (): FollowUpDraft => (value.followUp ? { enabled: true, ...value.followUp } : { enabled: false, days: 4, subject: "", body: "", more: [] });
  const [fu, setFu] = useState<FollowUpDraft>(startFu);
  const [dirty, setDirty] = useState(false);
  useLeaveGuard(
    useCallback(() => open && dirty, [open, dirty]),
    "Your changes to this campaign aren't saved. Leave anyway?"
  );
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();
  const set = (p: Partial<CampaignSettingsValue>) => {
    setDirty(true);
    setV((prev) => ({ ...prev, ...p }));
  };
  const changeFu = (next: FollowUpDraft) => {
    setDirty(true);
    setFu(next);
  };
  const accountGone = !accounts.some((a) => a.id === v.accountId);

  function save() {
    setError("");
    setNote("");
    if (demo) return setError("Demo mode: nothing changes.");
    start(async () => {
      const result = await updateCampaignSettingsAction(id, { ...v, followUp: fu.enabled ? { days: fu.days, subject: fu.subject, body: fu.body, more: fu.more } : null });
      if (!result.ok) return setError(result.error);
      setNote(status === "paused" ? "Saved. It applies to everything still to go out; Resume re-checks the queue first." : "Saved.");
      setDirty(false);
      setOpen(false);
      router.refresh();
    });
  }

  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-secondary max-w-full max-sm:w-full max-sm:px-3 max-sm:tracking-[0.05em]" onClick={() => setOpen(true)}>
          {draft ? "Change settings and follow-ups" : "Change this campaign"}
        </button>
        {note && (
          <span role="status" className="text-[15px] text-[var(--color-text-muted)]">
            {note}
          </span>
        )}
      </div>
    );
  }

  return (
    <section aria-labelledby={`settings-${id}`} className="card p-5 sm:p-6">
      <h2 id={`settings-${id}`} className="text-[17px] font-semibold text-[var(--color-text)]">
        Change this campaign
      </h2>
      <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">
        Changes apply to every email still to go out, follow-ups included. Emails already sent stay as they were.
      </p>
      <div className="mt-3">
        <div className={ROW}>
          <label htmlFor={`acc-${id}`} className={LABEL}>
            Sent from
          </label>
          <div>
            <select id={`acc-${id}`} className="field !w-auto" value={v.accountId} onChange={(e) => set({ accountId: e.target.value })}>
              {accountGone && <option value={v.accountId}>Pick an address</option>}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.address}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[14px] text-[var(--color-text-dim)]">Follow-ups to people already emailed come from this address too.</p>
          </div>
        </div>
        {!draft && (
          <>
            <div className={ROW}>
              <label htmlFor={`daily-${id}`} className={LABEL}>
                How many a day
              </label>
              <select id={`daily-${id}`} className="field !w-auto" value={v.dailyLimit} onChange={(e) => set({ dailyLimit: Number(e.target.value) })}>
                {paceOptions(mailboxCap, v.dailyLimit).map((d) => (
                  <option key={d} value={d}>
                    {d} a weekday{d === DEFAULT_DAILY_LIMIT ? " (safest)" : ""}
                  </option>
                ))}
              </select>
            </div>
            <div className={ROW}>
              <span className={LABEL}>Signature</span>
              <label className="flex cursor-pointer items-center gap-2 pt-2 text-[15px] text-[var(--color-text)]">
                <input type="checkbox" checked={v.includeSignature} onChange={(e) => set({ includeSignature: e.target.checked })} className="h-[18px] w-[18px] accent-[var(--color-accent)]" />
                Add the signature under each email
              </label>
            </div>
          </>
        )}
        <div className={ROW}>
          <label htmlFor={`pace-${id}`} className={LABEL}>
            Most a minute
          </label>
          <select id={`pace-${id}`} className="field !w-auto" value={v.perMinute} onChange={(e) => set({ perMinute: Number(e.target.value) })}>
            {[...new Set([1, 2, 5, 10, 20, MAX_PER_MINUTE, v.perMinute])]
              .sort((a, b) => a - b)
              .map((d) => (
                <option key={d} value={d}>
                  {d} a minute
                </option>
              ))}
          </select>
        </div>
        {v.maxLeads !== undefined && (
          <div className={ROW}>
            <label htmlFor={`max-${id}`} className={LABEL}>
              Most people to email
            </label>
            <div>
              <input
                id={`max-${id}`}
                type="number"
                inputMode="numeric"
                min={1}
                max={5000}
                placeholder="No maximum"
                className="field !w-[160px]"
                value={v.maxLeads ?? ""}
                onChange={(e) => set({ maxLeads: e.target.value === "" ? null : Number(e.target.value) })}
              />
              <p className="mt-1 text-[14px] text-[var(--color-text-dim)]">
                Once this many first emails are out, the campaign finishes and anyone still queued is marked held back, not sent. Follow-ups to people already emailed still go. Raise it before then to reach more people. Leave it empty for no maximum.
              </p>
            </div>
          </div>
        )}
        {v.agentNote !== undefined && (
          <div className={ROW}>
            <label htmlFor={`note-${id}`} className={LABEL}>
              Instructions for the AI
            </label>
            <div>
              <textarea
                id={`note-${id}`}
                className="field min-h-[110px] leading-relaxed"
                maxLength={2000}
                placeholder="For example: Offer the website and booking setup only. Keep it short. Don't mention pricing."
                value={v.agentNote}
                onChange={(e) => set({ agentNote: e.target.value })}
              />
              <p className="mt-1 text-[14px] text-[var(--color-text-dim)]">
                What to offer and how to say it, for this batch. The AI reads it when you send an email back for a rewrite. It never changes an email on its own.
              </p>
            </div>
          </div>
        )}
        <div className={ROW}>
          <span className={LABEL}>Shared email</span>
          <div className="space-y-2">
            <p className="text-[14px] text-[var(--color-text-dim)]">
              {sharedUsers
                ? `Goes to the ${sharedUsers === 1 ? "one person" : `${sharedUsers} people`} with no email of their own.`
                : "Everyone queued has their own email, so this is only a fallback."}
              {draft && sharedUsers ? " Changing it takes their approval off." : ""}
            </p>
            <input aria-label="Shared subject" className="field font-semibold" maxLength={200} value={v.subject} onChange={(e) => set({ subject: e.target.value })} />
            <MergeEditor id={`body-${id}`} labelledBy={`settings-${id}`} className="min-h-[160px] leading-relaxed" value={v.body} onChange={(body) => set({ body })} />
          </div>
        </div>
        <div className={ROW}>
          <span className={LABEL}>Follow-ups</span>
          <div className="space-y-3">
            <label className="flex cursor-pointer items-center gap-2 pt-2 text-[15px] text-[var(--color-text)]">
              <input type="checkbox" className="h-[18px] w-[18px] accent-[var(--color-accent)]" checked={fu.enabled} onChange={(e) => changeFu({ ...fu, enabled: e.target.checked })} />
              Follow up with anyone who doesn&rsquo;t reply
            </label>
            {fu.enabled && (
              <>
                <FollowUpFields id={`fu1-${id}`} step={fu} extraFields={extraFields} onChange={(s) => changeFu({ ...fu, ...s })} />
                {fu.more.map((m, i) => (
                  <FollowUpFields
                    key={i}
                    id={`fu${i + 2}-${id}`}
                    step={m}
                    extraFields={extraFields}
                    onChange={(s) => changeFu({ ...fu, more: fu.more.map((x, j) => (j === i ? { ...x, ...s } : x)) })}
                    onRemove={() => changeFu({ ...fu, more: fu.more.filter((_, j) => j !== i) })}
                  />
                ))}
                {fu.more.length < MAX_EXTRA_FOLLOW_UPS && (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={() => changeFu({ ...fu, more: [...fu.more, { days: 5, subject: "", body: "" }] })}>
                    Add another follow-up
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-secondary" disabled={pending} onClick={save}>
          {pending && <Spinner />}
          Save changes
        </button>
        <button
          type="button"
          className="btn-quiet text-[15px]"
          disabled={pending}
          onClick={() => {
            setV(value);
            setFu(startFu());
            setDirty(false);
            setOpen(false);
            setError("");
          }}
        >
          Cancel
        </button>
        {error && (
          <p role="alert" className="text-[15px] text-[var(--color-hot)]">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
