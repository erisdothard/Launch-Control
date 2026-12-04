"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import LocalDate from "@/components/admin/LocalDate";
import { capWords, rampOn, type MailboxLimits } from "@/lib/email/mailboxCap";
import { hourWords, type SendWindow } from "@/lib/email/sendWindow";
import { dnsSummary, NO_COMPLAINT_FEED, rateWords, type DnsStatus, type HealthCounts } from "@/lib/agents/sendingStatus";
import { updateBatchDefaultsAction, updateMailboxLimitsAction, updateSendWindowAction } from "./sendingActions";

// Sending limits and sending health (Max's Nov 25 list, section 5): each address's daily limit and
// optional gradual increase, the hours campaign email goes out, how big an AI batch is, and what the
// safety checks last found. Lives beside AutomationSection in the Autopilot tab. Every control here
// is read by the sender on its next pass; nothing is sent from this page.

export interface SendingAccount {
  id: string;
  address: string;
  limits: MailboxLimits;
}

export interface SendingLimitsProps {
  accounts: SendingAccount[];
  window: SendWindow;
  batch: { maxLeads: number; note: string };
  halted: boolean;
  haltUnknown: boolean;
  haltReasons: string[];
  dns: DnsStatus;
  health: HealthCounts | null;
  healthDays: number;
  /** The team's day, YYYY-MM-DD: where a gradual increase counts from. */
  today: string;
  lookbackDays: number;
}

const CARD = "card p-5 sm:p-8";
const H3 = "text-[19px] font-semibold text-[var(--color-text)]";
const LEDE = "mt-1.5 text-[15px] leading-relaxed text-[var(--color-text-muted)]";
const NUM = "field !w-[110px] tabular";
const HOURS = Array.from({ length: 25 }, (_, h) => h);

function Saved({ state }: { state: { text: string; bad: boolean } | null }) {
  if (!state) return null;
  return (
    <span role={state.bad ? "alert" : "status"} className={`text-[15px] ${state.bad ? "text-[var(--color-hot)]" : "text-[var(--color-success)]"}`}>
      {state.text}
    </span>
  );
}

function useSave() {
  const router = useRouter();
  const [state, setState] = useState<{ text: string; bad: boolean } | null>(null);
  const [pending, start] = useTransition();
  const run = (action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setState(null);
    start(async () => {
      const result = await action();
      setState(result.ok ? { text: "✓ Saved", bad: false } : { text: result.error, bad: true });
      if (result.ok) router.refresh();
    });
  };
  return { state, pending, run };
}

function HealthCard({ halted, haltUnknown, haltReasons, dns, health, healthDays }: Pick<SendingLimitsProps, "halted" | "haltUnknown" | "haltReasons" | "dns" | "health" | "healthDays">) {
  const tone = (state: string) => (state === "pass" ? "text-[var(--color-success)]" : state === "fail" ? "text-[var(--color-hot)]" : "text-[var(--color-text-dim)]");
  const word = (state: string) => (state === "pass" ? "Passing" : state === "fail" ? "Needs fixing" : "Not checked");
  return (
    <div className={`${CARD} ${halted ? "shadow-[inset_4px_0_0_var(--color-hot)]" : ""}`}>
      <h3 className={H3}>Sending health</h3>
      <p className={LEDE}>
        {halted
          ? haltUnknown
            ? "The CRM can't confirm that sending is clear right now, so nothing is being sent."
            : "Sending is stopped. A safety check stopped all outgoing email, and only the owner can turn it back on."
          : "Email is going out normally. The safety checks run before every batch."}
      </p>
      {halted && haltReasons.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-[15px] leading-relaxed text-[var(--color-text)]">
          {haltReasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      )}

      <div className="mt-6 border-t border-[var(--color-border)] pt-5">
        <p className="text-[15px] text-[var(--color-text)]">{dnsSummary(dns)}</p>
        {!dns.never && (
          <ul className="mt-3">
            {dns.lines.map((l) => (
              <li key={l.label} className="grid grid-cols-[80px_minmax(0,1fr)] gap-x-4 gap-y-0.5 border-t border-[var(--color-border)] py-2.5 first:border-0 sm:grid-cols-[80px_130px_minmax(0,1fr)]">
                <span className="text-[15px] font-semibold text-[var(--color-text)]">{l.label}</span>
                <span className={`text-[15px] ${tone(l.state)}`}>{word(l.state)}</span>
                <span className="col-span-2 text-[14.5px] text-[var(--color-text-muted)] sm:col-span-1">{l.state === "fail" && l.detail ? l.detail : l.what}</span>
              </li>
            ))}
          </ul>
        )}
        {dns.checkedAt && (
          <p className="mt-2 text-[14px] text-[var(--color-text-dim)]">
            Last checked <LocalDate iso={dns.checkedAt} options={{ month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} />.
          </p>
        )}
      </div>

      <div className="mt-6 border-t border-[var(--color-border)] pt-5">
        {health ? (
          <dl className="grid grid-cols-1 gap-3 text-[15px] sm:grid-cols-3">
            <div>
              <dt className="text-[var(--color-text-dim)]">Emails sent, last {healthDays} days</dt>
              <dd className="tabular text-[var(--color-text)]">{health.sends}</dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-dim)]">Bounced</dt>
              <dd className="tabular text-[var(--color-text)]">{rateWords(health.bounces, health.sends)}</dd>
            </div>
            <div>
              <dt className="text-[var(--color-text-dim)]">Unsubscribed</dt>
              <dd className="tabular text-[var(--color-text)]">{rateWords(health.unsubscribes, health.sends)}</dd>
            </div>
          </dl>
        ) : (
          <p className="text-[15px] text-[var(--color-text-muted)]">The bounce and unsubscribe counts couldn&rsquo;t be read just now.</p>
        )}
        <p className="mt-3 text-[14.5px] leading-relaxed text-[var(--color-text-dim)]">
          {NO_COMPLAINT_FEED} A campaign pauses itself when too many of its emails bounce, and all sending stops when a mailbox&rsquo;s bounce rate gets too high.
        </p>
      </div>
    </div>
  );
}

function WindowCard({ window }: { window: SendWindow }) {
  const [start, setStart] = useState(window.startHour);
  const [end, setEnd] = useState(window.endHour);
  const { state, pending, run } = useSave();
  const changed = start !== window.startHour || end !== window.endHour;
  return (
    <div className={CARD}>
      <h3 className={H3}>Sending hours</h3>
      <p className={LEDE}>Campaign email goes out on weekdays between these hours, Eastern time, spread across the day. Nothing goes out at weekends.</p>
      <div className="mt-4 flex flex-wrap items-end gap-4">
        <label className="text-sm text-[var(--color-text-dim)]">
          From
          <select className="field mt-1 block !w-auto" value={start} onChange={(e) => setStart(Number(e.target.value))}>
            {HOURS.slice(0, 24).map((h) => (
              <option key={h} value={h}>
                {hourWords(h)}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-[var(--color-text-dim)]">
          Until
          <select className="field mt-1 block !w-auto" value={end} onChange={(e) => setEnd(Number(e.target.value))}>
            {HOURS.slice(1).map((h) => (
              <option key={h} value={h}>
                {hourWords(h)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-secondary" disabled={pending || !changed || end <= start} onClick={() => run(() => updateSendWindowAction(start, end))}>
          Save hours
        </button>
        <Saved state={end <= start ? { text: "The end has to be later than the start.", bad: true } : state} />
      </div>
    </div>
  );
}

function AccountRow({ account, today }: { account: SendingAccount; today: string }) {
  const l = account.limits;
  const [cap, setCap] = useState(l.dailyCap);
  const [ramp, setRamp] = useState(rampOn(l));
  const [startAt, setStartAt] = useState(l.rampStart ?? Math.min(10, l.dailyCap));
  const [step, setStep] = useState(l.rampStep ?? 5);
  const [every, setEvery] = useState(l.rampEveryDays ?? 7);
  const { state, pending, run } = useSave();
  const num = (set: (n: number) => void) => (e: React.ChangeEvent<HTMLInputElement>) => set(Math.max(0, Math.floor(Number(e.target.value) || 0)));

  function save() {
    run(() =>
      updateMailboxLimitsAction(account.id, {
        dailyCap: cap,
        // Keeps the day an increase already running started on; a new one starts today.
        ramp: ramp ? { start: startAt, step, everyDays: every, startedOn: rampOn(l) ? l.rampStartedOn : today } : null,
      })
    );
  }

  return (
    <li className="border-t border-[var(--color-border)] py-5 first:border-0 first:pt-0">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-[16px] font-semibold text-[var(--color-text)]">{account.address}</p>
          <p className="mt-0.5 text-[14.5px] text-[var(--color-text-muted)]">{capWords(l, today)}</p>
        </div>
        <label className="text-sm text-[var(--color-text-dim)]">
          Most campaign emails a day
          <input type="number" inputMode="numeric" min={1} max={2000} className={`${NUM} mt-1 block`} value={cap || ""} onChange={num(setCap)} />
        </label>
      </div>
      <label className="mt-4 flex cursor-pointer items-center gap-2 text-[15px] text-[var(--color-text)]">
        <input type="checkbox" className="h-[18px] w-[18px] accent-[var(--color-accent)]" checked={ramp} onChange={(e) => setRamp(e.target.checked)} />
        Build up gradually
      </label>
      {ramp && (
        <div className="mt-3 flex flex-wrap items-end gap-4">
          <label className="text-sm text-[var(--color-text-dim)]">
            Start at
            <input type="number" inputMode="numeric" min={1} max={cap} className={`${NUM} mt-1 block`} value={startAt || ""} onChange={num(setStartAt)} />
          </label>
          <label className="text-sm text-[var(--color-text-dim)]">
            Add
            <input type="number" inputMode="numeric" min={1} max={500} className={`${NUM} mt-1 block`} value={step || ""} onChange={num(setStep)} />
          </label>
          <label className="text-sm text-[var(--color-text-dim)]">
            Every (days)
            <input type="number" inputMode="numeric" min={1} max={90} className={`${NUM} mt-1 block`} value={every || ""} onChange={num(setEvery)} />
          </label>
          <p className="basis-full text-[14.5px] text-[var(--color-text-muted)]">
            The limit starts at {startAt || "…"} a day and goes up by {step || "…"} every {every === 1 ? "day" : `${every || "…"} days`} until it reaches {cap || "…"}.
          </p>
        </div>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-secondary btn-sm" disabled={pending} onClick={save}>
          Save this address
        </button>
        <Saved state={state} />
      </div>
    </li>
  );
}

function BatchCard({ batch }: { batch: { maxLeads: number; note: string } }) {
  const [size, setSize] = useState(batch.maxLeads);
  const [note, setNote] = useState(batch.note);
  const { state, pending, run } = useSave();
  return (
    <div className={CARD}>
      <h3 className={H3}>Batches the AI writes</h3>
      <p className={LEDE}>How many first emails go in one batch for you to review, and what the AI should offer. These apply to the next batches it writes; a batch already waiting keeps its own.</p>
      <div className="mt-4 flex flex-col gap-4">
        <label className="text-sm text-[var(--color-text-dim)]">
          Most emails in a batch
          <input type="number" inputMode="numeric" min={1} max={50} className={`${NUM} mt-1 block`} value={size || ""} onChange={(e) => setSize(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
        </label>
        <label className="text-sm text-[var(--color-text-dim)]" htmlFor="batch-note">
          Instructions and what we&rsquo;re offering
        </label>
        <textarea
          id="batch-note"
          className="field -mt-3 min-h-[110px] leading-relaxed"
          maxLength={2000}
          placeholder="For example: This month offer the website and booking setup. Mention the free audit. Don't bring up pricing."
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => run(() => updateBatchDefaultsAction(size, note))}>
            Save
          </button>
          <Saved state={state} />
        </div>
      </div>
    </div>
  );
}

export default function SendingLimitsSection(props: SendingLimitsProps) {
  return (
    <section aria-labelledby="sending-heading" className="mt-10 space-y-5">
      <div>
        <h2 id="sending-heading" className="text-[22px] font-semibold tracking-[-0.02em] text-[var(--color-steel)]">
          Sending limits and health
        </h2>
        <p className="mt-1.5 text-base text-[var(--color-text-muted)]">How much goes out, when, and whether it is landing. The sender reads these before every batch.</p>
      </div>
      <HealthCard halted={props.halted} haltUnknown={props.haltUnknown} haltReasons={props.haltReasons} dns={props.dns} health={props.health} healthDays={props.healthDays} />
      <div className={CARD}>
        <h3 className={H3}>Daily limit for each address</h3>
        <p className={LEDE}>
          The most campaign email one address sends in a day, across all its campaigns, first emails and campaign follow-ups together. A new address is safer starting low; there is no number that is safe for everyone.
        </p>
        {props.accounts.length ? (
          <ul className="mt-5">
            {props.accounts.map((a) => (
              <AccountRow key={a.id} account={a} today={props.today} />
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-[15px] text-[var(--color-text-muted)]">Connect a sending address in Signatures first.</p>
        )}
      </div>
      <WindowCard window={props.window} />
      <BatchCard batch={props.batch} />
      <p className="text-[14.5px] text-[var(--color-text-dim)]">
        A newly connected mailbox is read back {props.lookbackDays} days, so the CRM knows who you have already been emailing. Reading further back is a setting your CRM owner can change with you.
      </p>
    </section>
  );
}
