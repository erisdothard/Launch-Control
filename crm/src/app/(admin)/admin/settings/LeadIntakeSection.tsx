"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import LocalDate from "@/components/admin/LocalDate";
import { createIntakeEndpointAction, saveIntakeReplySettingsAction, setIntakeAutoReplyAction, setIntakeEndpointActiveAction } from "./intakeActions";
import { Switch } from "./AutomationSection";
import BookingLinkSettings from "./BookingLinkSettings";
import TextingSettings, { type TextingView } from "./TextingSettings";
import type { BookingSettings } from "@/lib/booking/slots";

// Lead intake (dealer product, steps 1 and 2): the secret URLs a dealer's lead sources post to. Each
// one takes ADF XML, Boats Group LeadFlow JSON, or a forwarded lead email, and every lead that
// arrives becomes a lead here (or is added to the one already on file for that email or phone).
// Each also has its Instant reply switch: on, a new lead's first reply is written and sent at once;
// off, it is written and waits as a draft in Today (lib/leads/instantReply.ts).

export interface IntakeEndpointView {
  id: string;
  label: string;
  url: string;
  active: boolean;
  createdAt: string;
  received: number;
  failed: number;
  lastReceivedAt: string | null;
  autoReply: boolean;
  dealerName: string;
  sendAccountId: string | null;
  replyNote: string;
  /** False until the instant-reply migration is applied. */
  replySettingsReady: boolean;
  /** Booking link settings (step 3), and false until its migration is applied. */
  booking: BookingSettings;
  bookingReady: boolean;
  /** Texting settings (step 4); null until its migration is applied. */
  sms: TextingView | null;
}

/** A connected address a reply can be sent from. */
export interface SendingAccountView {
  id: string;
  address: string;
}

// Same limits as the store (server-only, so not imported here).
const DEALER_NAME_MAX = 120;
const REPLY_NOTE_MAX = 1000;

interface LeadIntakeSectionProps {
  endpoints: IntakeEndpointView[];
  accounts: SendingAccountView[];
  /** Null when the list couldn't be read (the table isn't there yet, or the database had a bad moment). */
  loadError: string | null;
  /** The demo has no service key, so its URLs refuse every post. */
  demo: boolean;
  /** Why this deployment can't make booking links; null when it can. */
  bookingServerNote: string | null;
  /** Why this deployment can't text (Twilio keys missing, the demo); null when it can. */
  smsServerNote: string | null;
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

function InstantReply({ endpoint, accounts }: { endpoint: IntakeEndpointView; accounts: SendingAccountView[] }) {
  const router = useRouter();
  const [on, setOn] = useState(endpoint.autoReply);
  const [savedOn, setSavedOn] = useState(endpoint.autoReply);
  const [dealerName, setDealerName] = useState(endpoint.dealerName);
  const [accountId, setAccountId] = useState(endpoint.sendAccountId ?? "");
  const [replyNote, setReplyNote] = useState(endpoint.replyNote);
  const [switchNote, setSwitchNote] = useState<Note>(null);
  const [formNote, setFormNote] = useState<Note>(null);
  const [toggling, startToggle] = useTransition();
  const [saving, startSave] = useTransition();
  // The server's value wins when it changes (a save that had to turn it off, another person's edit).
  if (endpoint.autoReply !== savedOn) {
    setSavedOn(endpoint.autoReply);
    setOn(endpoint.autoReply);
  }

  const known = accounts.some((a) => a.id === accountId);
  const dirty = dealerName !== endpoint.dealerName || accountId !== (endpoint.sendAccountId ?? "") || replyNote !== endpoint.replyNote;

  function toggle(next: boolean) {
    setSwitchNote(null);
    setOn(next);
    startToggle(async () => {
      const result = await setIntakeAutoReplyAction(endpoint.id, next);
      if (result.ok) {
        setSwitchNote({ text: next ? "✓ On" : "✓ Off", bad: false });
        router.refresh();
      } else {
        setOn(!next);
        setSwitchNote({ text: result.error, bad: true });
      }
    });
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setFormNote(null);
    startSave(async () => {
      const result = await saveIntakeReplySettingsAction(endpoint.id, { dealerName, sendAccountId: accountId, replyNote });
      if (result.ok) {
        const turnedOff = on && (!dealerName.trim() || !accountId);
        setFormNote({ text: turnedOff ? "✓ Saved. Instant reply is off until both a dealer name and a sending address are set." : "✓ Saved", bad: false });
        router.refresh();
      } else setFormNote({ text: result.error, bad: true });
    });
  }

  if (!endpoint.replySettingsReady) {
    return <p className="mt-4 text-[14.5px] text-[var(--color-text-dim)]">Instant reply appears here once the database update for it is applied.</p>;
  }

  return (
    <div className={`mt-4 rounded-[var(--radius-md)] p-4 ${on ? "shadow-[inset_0_0_0_1px_var(--color-success)]" : "shadow-[inset_0_0_0_1px_var(--color-border)]"}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-baseline gap-3">
            <span id={`instant-${endpoint.id}`} className="text-[17px] font-semibold text-[var(--color-text)]">
              Instant reply
            </span>
            <span className={`font-[family-name:var(--font-display)] text-[10px] tracking-[var(--tracking-signage)] ${on ? "text-[var(--color-success)]" : "text-[var(--color-text-dim)]"}`}>
              {on ? "ON" : "OFF"}
            </span>
          </p>
          <p className="mt-1 text-[14.5px] leading-relaxed text-[var(--color-text-muted)]">
            {on
              ? "A new lead gets its first reply right away, written by AI and sent from the address below. Anything it can't stand behind waits as a draft instead."
              : "A new lead's first reply is written by AI and waits in Today as a draft for a person to check and send."}
          </p>
        </div>
        <Switch checked={on} onChange={toggle} label={`Instant reply for ${endpoint.label}`} disabled={toggling} />
      </div>
      {switchNote && (
        <p className="mt-2">
          <Status note={switchNote} />
        </p>
      )}

      <form onSubmit={save} className="mt-4 grid gap-3 border-t border-[var(--color-border)] pt-4 sm:grid-cols-2">
        <label className="text-sm text-[var(--color-text-dim)]">
          Dealer name
          <input
            className="field mt-1 block"
            value={dealerName}
            maxLength={DEALER_NAME_MAX}
            placeholder="As customers know them"
            onChange={(e) => setDealerName(e.target.value)}
          />
        </label>
        <label className="text-sm text-[var(--color-text-dim)]">
          Sending address
          <select className="field mt-1 block" value={known ? accountId : ""} onChange={(e) => setAccountId(e.target.value)}>
            <option value="">Pick one</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.address}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm text-[var(--color-text-dim)] sm:col-span-2">
          Dealer&rsquo;s notes for the reply
          <textarea
            className="field mt-1 block min-h-[88px]"
            value={replyNote}
            maxLength={REPLY_NOTE_MAX}
            placeholder="Hours, address, who to ask for. The reply only states facts that are here or in the lead."
            onChange={(e) => setReplyNote(e.target.value)}
          />
        </label>
        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button type="submit" className="btn btn-secondary btn-sm" disabled={saving || !dirty}>
            {saving ? "Saving…" : "Save reply settings"}
          </button>
          <Status note={formNote} />
        </div>
      </form>
    </div>
  );
}

interface EndpointRowProps {
  endpoint: IntakeEndpointView;
  accounts: SendingAccountView[];
  bookingServerNote: string | null;
  smsServerNote: string | null;
}

function EndpointRow({ endpoint, accounts, bookingServerNote, smsServerNote }: EndpointRowProps) {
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
      <InstantReply endpoint={endpoint} accounts={accounts} />
      {endpoint.replySettingsReady && (
        <BookingLinkSettings endpointId={endpoint.id} label={endpoint.label} booking={endpoint.booking} ready={endpoint.bookingReady} serverNote={bookingServerNote} />
      )}
      {endpoint.replySettingsReady && (
        <TextingSettings endpointId={endpoint.id} label={endpoint.label} dealerName={endpoint.dealerName} sms={endpoint.sms} serverNote={smsServerNote} />
      )}
    </li>
  );
}

export default function LeadIntakeSection({ endpoints, accounts, loadError, demo, bookingServerNote, smsServerNote }: LeadIntakeSectionProps) {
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
                <EndpointRow key={e.id} endpoint={e} accounts={accounts} bookingServerNote={bookingServerNote} smsServerNote={smsServerNote} />
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
