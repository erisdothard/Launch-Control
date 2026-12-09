"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ADDRESS_MAX, DAYS_AHEAD_MAX, DAYS_AHEAD_MIN, SLOT_MINUTES, VISIT_TYPES_MAX, WEEKDAYS, type BookingSettings, type OpenHours } from "@/lib/booking/slots";
import { saveIntakeBookingSettingsAction, setIntakeBookingAction } from "./intakeActions";
import { Switch } from "./AutomationSection";

// Booking link (dealer product, step 3), one per intake point, under its Instant reply. On: each new
// lead's first reply sends them to their own booking page (/book/<token>) to pick a visit or test
// ride; the visit lands on the calendar, on the lead and in Today. Off: the reply asks what day and
// time works, as before.

const ZONES = [
  "America/New_York",
  "America/Chicago",
  "America/Denver",
  "America/Phoenix",
  "America/Los_Angeles",
  "America/Anchorage",
  "Pacific/Honolulu",
  "America/Puerto_Rico",
  "America/Halifax",
  "America/Toronto",
  "America/Winnipeg",
  "America/Edmonton",
  "America/Vancouver",
];
const NOTICE_HOURS = [0, 1, 2, 4, 12, 24, 48];

type Note = { text: string; bad: boolean } | null;
type HoursRow = { on: boolean; open: string; close: string };

function Status({ note }: { note: Note }) {
  if (!note) return null;
  return (
    <span role={note.bad ? "alert" : "status"} className={`text-[15px] ${note.bad ? "text-[var(--color-hot)]" : "text-[var(--color-success)]"}`}>
      {note.text}
    </span>
  );
}

const rowsOf = (hours: (OpenHours | null)[]): HoursRow[] => WEEKDAYS.map((_, i) => ({ on: Boolean(hours[i]), open: hours[i]?.open ?? "09:00", close: hours[i]?.close ?? "17:00" }));

interface BookingLinkSettingsProps {
  endpointId: string;
  label: string;
  booking: BookingSettings;
  /** False until migration 20261208000005 is applied. */
  ready: boolean;
  /** Why this deployment can't make links (a missing secret or public address); null when it can. */
  serverNote: string | null;
}

export default function BookingLinkSettings({ endpointId, label, booking, ready, serverNote }: BookingLinkSettingsProps) {
  const router = useRouter();
  const [on, setOn] = useState(booking.enabled);
  const [savedOn, setSavedOn] = useState(booking.enabled);
  const [rows, setRows] = useState<HoursRow[]>(() => rowsOf(booking.hours));
  const [slotMinutes, setSlotMinutes] = useState(String(booking.slotMinutes));
  const [daysAhead, setDaysAhead] = useState(String(booking.daysAhead));
  const [noticeHours, setNoticeHours] = useState(String(Math.round(booking.minNoticeMinutes / 60)));
  const [timeZone, setTimeZone] = useState(booking.timeZone);
  const [visitTypes, setVisitTypes] = useState(booking.visitTypes.join(", "));
  const [address, setAddress] = useState(booking.address);
  const [switchNote, setSwitchNote] = useState<Note>(null);
  const [formNote, setFormNote] = useState<Note>(null);
  const [toggling, startToggle] = useTransition();
  const [saving, startSave] = useTransition();
  // The server's value wins when it changes (a save that had to turn it off, another person's edit).
  if (booking.enabled !== savedOn) {
    setSavedOn(booking.enabled);
    setOn(booking.enabled);
  }

  if (!ready) {
    return <p className="mt-3 text-[14.5px] text-[var(--color-text-dim)]">Booking link appears here once the database update for it is applied.</p>;
  }

  const zones = ZONES.includes(timeZone) ? ZONES : [timeZone, ...ZONES];
  const slotChoices = SLOT_MINUTES.some((m) => String(m) === slotMinutes) ? SLOT_MINUTES : [Number(slotMinutes), ...SLOT_MINUTES];
  const noticeChoices = NOTICE_HOURS.some((h) => String(h) === noticeHours) ? NOTICE_HOURS : [Number(noticeHours), ...NOTICE_HOURS];

  function toggle(next: boolean) {
    setSwitchNote(null);
    setOn(next);
    startToggle(async () => {
      const result = await setIntakeBookingAction(endpointId, next);
      if (result.ok) {
        setSwitchNote({ text: next ? "✓ On" : "✓ Off", bad: false });
        router.refresh();
      } else {
        setOn(!next);
        setSwitchNote({ text: result.error, bad: true });
      }
    });
  }

  function setRow(i: number, patch: Partial<HoursRow>) {
    setRows((current) => current.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    setFormNote(null);
    startSave(async () => {
      const result = await saveIntakeBookingSettingsAction(endpointId, {
        hours: rows.map((r) => (r.on ? { open: r.open, close: r.close } : null)),
        slotMinutes: Number(slotMinutes),
        daysAhead: Number(daysAhead),
        minNoticeMinutes: Number(noticeHours) * 60,
        timeZone,
        visitTypes: visitTypes.split(","),
        address,
      });
      if (result.ok) {
        const turnedOff = on && !address.trim();
        setFormNote({ text: turnedOff ? "✓ Saved. Booking link is off until the address is set." : "✓ Saved", bad: false });
        router.refresh();
      } else setFormNote({ text: result.error, bad: true });
    });
  }

  return (
    <div className={`mt-4 rounded-[var(--radius-md)] p-4 ${on ? "shadow-[inset_0_0_0_1px_var(--color-success)]" : "shadow-[inset_0_0_0_1px_var(--color-border)]"}`}>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex items-baseline gap-3">
            <span className="text-[17px] font-semibold text-[var(--color-text)]">Booking link</span>
            <span className={`font-[family-name:var(--font-display)] text-[10px] tracking-[var(--tracking-signage)] ${on ? "text-[var(--color-success)]" : "text-[var(--color-text-dim)]"}`}>
              {on ? "ON" : "OFF"}
            </span>
          </p>
          <p className="mt-1 text-[14.5px] leading-relaxed text-[var(--color-text-muted)]">
            {on
              ? "Each new lead's first reply links to their own page to pick a time to visit or test ride. The visit lands on the calendar, on the lead and in Today, and they get a confirmation with a calendar invite."
              : "The first reply asks what day and time works. Turn this on to send each lead a page where they pick a time themselves."}
          </p>
          {serverNote && <p className="mt-1 text-[14.5px] text-[var(--color-warm)]">{serverNote}</p>}
        </div>
        <Switch checked={on} onChange={toggle} label={`Booking link for ${label}`} disabled={toggling} />
      </div>
      {switchNote && (
        <p className="mt-2">
          <Status note={switchNote} />
        </p>
      )}

      <form onSubmit={save} className="mt-4 grid gap-4 border-t border-[var(--color-border)] pt-4">
        <fieldset>
          <legend className="text-sm text-[var(--color-text-dim)]">Open hours</legend>
          <div className="mt-2 grid gap-2">
            {rows.map((r, i) => (
              <div key={WEEKDAYS[i]} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <label className="flex min-w-[130px] items-center gap-2 text-[15px] text-[var(--color-text)]">
                  <input type="checkbox" className="h-5 w-5 accent-[var(--color-accent)]" checked={r.on} onChange={(e) => setRow(i, { on: e.target.checked })} />
                  {WEEKDAYS[i]}
                </label>
                {r.on ? (
                  <span className="flex items-center gap-2">
                    <input
                      type="time"
                      step={900}
                      aria-label={`${WEEKDAYS[i]} opens`}
                      className="field w-[130px] tabular"
                      value={r.open}
                      onChange={(e) => setRow(i, { open: e.target.value })}
                    />
                    <span className="text-[var(--color-text-dim)]">to</span>
                    <input
                      type="time"
                      step={900}
                      aria-label={`${WEEKDAYS[i]} closes`}
                      className="field w-[130px] tabular"
                      value={r.close}
                      onChange={(e) => setRow(i, { close: e.target.value })}
                    />
                  </span>
                ) : (
                  <span className="text-[14.5px] text-[var(--color-text-dim)]">Closed</span>
                )}
              </div>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-[var(--color-text-dim)]">
            Time zone
            <select className="field mt-1 block" value={timeZone} onChange={(e) => setTimeZone(e.target.value)}>
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, " ")}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-[var(--color-text-dim)]">
            Visit length
            <select className="field mt-1 block" value={slotMinutes} onChange={(e) => setSlotMinutes(e.target.value)}>
              {slotChoices.map((m) => (
                <option key={m} value={String(m)}>
                  {m} minutes
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-[var(--color-text-dim)]">
            Days ahead buyers can book
            <input
              type="number"
              min={DAYS_AHEAD_MIN}
              max={DAYS_AHEAD_MAX}
              className="field mt-1 block tabular"
              value={daysAhead}
              onChange={(e) => setDaysAhead(e.target.value)}
            />
          </label>
          <label className="text-sm text-[var(--color-text-dim)]">
            Minimum notice
            <select className="field mt-1 block" value={noticeHours} onChange={(e) => setNoticeHours(e.target.value)}>
              {noticeChoices.map((h) => (
                <option key={h} value={String(h)}>
                  {h === 0 ? "None" : h === 1 ? "1 hour" : `${h} hours`}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-[var(--color-text-dim)] sm:col-span-2">
            Visit types
            <input className="field mt-1 block" value={visitTypes} placeholder="Visit, Test ride" onChange={(e) => setVisitTypes(e.target.value)} />
            <span className="mt-1 block text-[13.5px] text-[var(--color-text-dim)]">Separated by commas, up to {VISIT_TYPES_MAX}. Buyers pick one.</span>
          </label>
          <label className="text-sm text-[var(--color-text-dim)] sm:col-span-2">
            Dealer&rsquo;s address
            <textarea
              className="field mt-1 block min-h-[72px]"
              value={address}
              maxLength={ADDRESS_MAX}
              placeholder="Street, city, state. Shown on the booking page and in the calendar invite."
              onChange={(e) => setAddress(e.target.value)}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" className="btn btn-secondary btn-sm" disabled={saving}>
            {saving ? "Saving…" : "Save booking settings"}
          </button>
          <Status note={formNote} />
        </div>
      </form>
    </div>
  );
}
