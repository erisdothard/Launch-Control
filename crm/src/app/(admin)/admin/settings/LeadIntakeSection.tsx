"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import LocalDate from "@/components/admin/LocalDate";
import { createIntakeEndpointAction, setIntakeEndpointActiveAction } from "./intakeActions";

// Lead intake (dealer product, step 1): the secret URLs a dealer's lead sources post to. Each one
// takes ADF XML, Boats Group LeadFlow JSON, or a forwarded lead email, and every lead that arrives
// becomes a lead here (or is added to the one already on file for that email or phone).

export interface IntakeEndpointView {
  id: string;
  label: string;
  url: string;
  active: boolean;
  createdAt: string;
  received: number;
  failed: number;
  lastReceivedAt: string | null;
}

interface LeadIntakeSectionProps {
  endpoints: IntakeEndpointView[];
  /** Null when the list couldn't be read (the table isn't there yet, or the database had a bad moment). */
  loadError: string | null;
  /** The demo has no service key, so its URLs refuse every post. */
  demo: boolean;
}

const CARD = "card p-5 sm:p-8";
const H3 = "text-[19px] font-semibold text-[var(--color-text)]";
const LEDE = "mt-1.5 text-[15px] leading-relaxed text-[var(--color-text-muted)]";
const DATE: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" };

type Note = { text: string; bad: boolean } | null;

function Status({ note }: { note: Note }) {
  if (!note) return null;
  return (
    <span role={note.bad ? "alert" : "status"} className={`text-[15px] ${note.bad ? "text-[var(--color-hot)]" : "text-[var(--color-success)]"}`}>
      {note.text}
    </span>
  );
}

function EndpointRow({ endpoint }: { endpoint: IntakeEndpointView }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState<Note>(null);

  function copy() {
    navigator.clipboard.writeText(endpoint.url).then(
      () => setNote({ text: "✓ Copied", bad: false }),
      () => setNote({ text: "Couldn't copy. Select the address and copy it by hand.", bad: true }),
    );
  }

  function toggle() {
    setNote(null);
    start(async () => {
      const result = await setIntakeEndpointActiveAction(endpoint.id, !endpoint.active);
      if (result.ok) router.refresh();
      else setNote({ text: result.error, bad: true });
    });
  }

  const activity =
    endpoint.received === 0 && endpoint.failed === 0
      ? "Nothing received yet."
      : `${endpoint.received} ${endpoint.received === 1 ? "lead" : "leads"} received${endpoint.failed ? `, ${endpoint.failed} couldn't be read` : ""}.`;

  return (
    <li className={`border-t border-[var(--color-border)] py-5 first:border-0 first:pt-0 ${endpoint.active ? "" : "opacity-70"}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 truncate text-[16px] font-semibold text-[var(--color-text)]">{endpoint.label}</p>
        <p className={`text-[14.5px] ${endpoint.active ? "text-[var(--color-success)]" : "text-[var(--color-text-dim)]"}`}>{endpoint.active ? "Receiving" : "Turned off"}</p>
      </div>
      <input
        readOnly
        aria-label={`Intake address for ${endpoint.label}`}
        value={endpoint.url}
        onFocus={(e) => e.currentTarget.select()}
        className="field mt-3 font-mono text-[13.5px] tabular"
      />
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-secondary btn-sm" onClick={copy} disabled={!endpoint.active}>
          Copy address
        </button>
        <button type="button" className="btn btn-quiet btn-sm" onClick={toggle} disabled={pending}>
          {endpoint.active ? "Turn off" : "Turn back on"}
        </button>
        <Status note={note} />
      </div>
      <p className="mt-2 text-[14.5px] text-[var(--color-text-muted)]">
        {activity}
        {endpoint.lastReceivedAt && (
          <>
            {" "}Last one <LocalDate iso={endpoint.lastReceivedAt} options={DATE} />.
          </>
        )}
      </p>
    </li>
  );
}

export default function LeadIntakeSection({ endpoints, loadError, demo }: LeadIntakeSectionProps) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [note, setNote] = useState<Note>(null);
  const [pending, start] = useTransition();

  function create(e: React.FormEvent) {
    e.preventDefault();
    setNote(null);
    start(async () => {
      const result = await createIntakeEndpointAction(label);
      if (result.ok) {
        setLabel("");
        setNote({ text: "✓ Added. Copy its address into the lead source.", bad: false });
        router.refresh();
      } else setNote({ text: result.error, bad: true });
    });
  }

  return (
    <div className="space-y-6">
      <div className={CARD}>
        <h3 className={H3}>Lead intake</h3>
        <p className={LEDE}>
          Give a dealer&rsquo;s lead sources one of these addresses and every lead they send lands here as a new inquiry, or on the lead already on file for that email or phone.
          Each address takes ADF XML (OEM programs, Dealer Spike, most dealer CRMs), Boats Group LeadFlow, and lead emails forwarded by an inbound-email service.
          ADF and LeadFlow emails that arrive in the synced Outlook mailbox are picked up too.
        </p>
        {demo && <p className="mt-3 text-[15px] text-[var(--color-text-dim)]">This is the demo: its addresses don&rsquo;t receive anything.</p>}

        <form onSubmit={create} className="mt-6 flex flex-wrap items-end gap-3 border-t border-[var(--color-border)] pt-5">
          <label className="min-w-[240px] flex-1 text-sm text-[var(--color-text-dim)]">
            Name
            <input
              className="field mt-1 block"
              value={label}
              maxLength={120}
              placeholder="Dealer, or dealer and source"
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={pending || !label.trim()}>
            {pending ? "Adding…" : "Add intake address"}
          </button>
          <Status note={note} />
        </form>
      </div>

      <div className={CARD}>
        <h3 className={H3}>Addresses</h3>
        {loadError ? (
          <p role="alert" className="mt-3 text-[15px] text-[var(--color-hot)]">
            {loadError}
          </p>
        ) : endpoints.length === 0 ? (
          <p className={LEDE}>None yet. Add one above for each dealer, or one per source if you want to see which source sends what.</p>
        ) : (
          <>
            <p className={LEDE}>Anyone with an address can post leads to it, so share it only with the lead source. Turn it off if it gets out.</p>
            <ul className="mt-5">
              {endpoints.map((e) => (
                <EndpointRow key={e.id} endpoint={e} />
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
