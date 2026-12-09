"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BOOKING_COPY, fill } from "@/lib/booking/copy";
import type { BookingPage, DayView, SlotView } from "@/lib/booking/server";
import type { BookingConsentView } from "@/lib/sms/bookingConsent";
import SmsConsentField from "@/components/sms/SmsConsentField";
import { bookVisitAction, cancelVisitAction } from "./actions";

// The booking page's interactive part: pick what, a day and a time; confirm name and phone; then the
// booked visit with Change time and Cancel. Phone first (one column, big targets); every group is a
// labelled set of toggle buttons, and each result is announced and takes focus.

type OpenPage = Extract<BookingPage, { state: "open" }>;
type Note = { text: string; bad: boolean } | null;

const P = BOOKING_COPY.page;
const LABEL = "text-[14px] font-medium text-[var(--color-text-dim)]";
const CHOICE_BASE =
  "min-h-11 rounded-[var(--radius-md)] px-3 text-[15px] font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-steel)]";
/** A choice's look, chosen or not: one set of colour classes at a time, so none fights another. */
const choice = (chosen: boolean) =>
  `${CHOICE_BASE} ${
    chosen
      ? "bg-[var(--color-steel)] text-[var(--color-on-steel)]"
      : "text-[var(--color-text)] shadow-[inset_0_0_0_1px_var(--color-border-bright)] hover:bg-[var(--color-bg-hover-strong)]"
  }`;

function Message({ note, id }: { note: Note; id?: string }) {
  if (!note) return null;
  return (
    <p id={id} role={note.bad ? "alert" : "status"} className={`mt-3 text-[15px] leading-relaxed ${note.bad ? "text-[var(--color-hot)]" : "text-[var(--color-success)]"}`}>
      {note.text}
    </p>
  );
}

interface BookingClientProps {
  token: string;
  page: OpenPage;
  /** The dealer's SMS consent box, or null when their texting is off. */
  smsConsent: BookingConsentView | null;
}

export default function BookingClient({ token, page, smsConsent }: BookingClientProps) {
  const router = useRouter();
  const [changing, setChanging] = useState(false);
  const [visitType, setVisitType] = useState(page.visitTypes[0] ?? "");
  const [dayIndex, setDayIndex] = useState(0);
  const [slot, setSlot] = useState<SlotView | null>(null);
  const [name, setName] = useState(page.name);
  const [phone, setPhone] = useState(page.phone);
  const [textsOk, setTextsOk] = useState(false);
  const [note, setNote] = useState<Note>(null);
  const [askCancel, setAskCancel] = useState(false);
  const [justCancelled, setJustCancelled] = useState(false);
  const [pending, start] = useTransition();
  const resultRef = useRef<HTMLHeadingElement>(null);
  const confirmRef = useRef<HTMLHeadingElement>(null);

  const day: DayView | undefined = page.days[Math.min(dayIndex, page.days.length - 1)];
  const picking = page.bookable && (!page.current || changing);

  // A new result (booked, moved, cancelled) takes focus, so a screen reader hears it at once; again
  // once the refreshed page has swapped in the booked visit.
  const booked = page.current;
  useEffect(() => {
    if (note && !note.bad) resultRef.current?.focus();
  }, [note, booked]);
  useEffect(() => {
    if (slot) confirmRef.current?.focus();
  }, [slot]);

  function book(e: React.FormEvent) {
    e.preventDefault();
    if (!slot) return;
    setNote(null);
    start(async () => {
      const result = await bookVisitAction(token, { start: slot.start, visitType, name, phone, smsConsent: Boolean(smsConsent) && textsOk });
      if (!result.ok) {
        setNote({ text: result.error, bad: true });
        // A time someone else just took: show the fresh list.
        if (result.error === BOOKING_COPY.errors.taken) {
          setSlot(null);
          router.refresh();
        }
        return;
      }
      setChanging(false);
      setSlot(null);
      setJustCancelled(false);
      setNote({ text: result.emailSent ? P.bookedEmail : P.bookedNoEmail, bad: false });
      router.refresh();
    });
  }

  function cancel() {
    setNote(null);
    start(async () => {
      const result = await cancelVisitAction(token);
      setAskCancel(false);
      if (!result.ok) {
        setNote({ text: result.error, bad: true });
        return;
      }
      setChanging(false);
      setJustCancelled(true);
      setNote({ text: P.cancelled, bad: false });
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      <header>
        {page.dealerName && <p className="font-[family-name:var(--font-display)] text-[11px] tracking-[var(--tracking-signage)] text-[var(--color-text-dim)] uppercase">{page.dealerName}</p>}
        <h1 className="mt-2 text-[30px] font-semibold leading-tight text-[var(--color-text-strong)] sm:text-[36px]">{P.title}</h1>
        <p className="mt-3 text-[16px] leading-relaxed text-[var(--color-text-muted)]">{P.lede}</p>
        {page.vehicle && <p className="mt-3 text-[16px] text-[var(--color-text)]">{fill(P.vehicle, { vehicle: page.vehicle })}</p>}
        {page.address && (
          <p className="mt-3 text-[15px] leading-relaxed text-[var(--color-text-muted)]">
            <span className={`${LABEL} block`}>{P.address}</span>
            <span className="mt-0.5 block whitespace-pre-line">{page.address}</span>
          </p>
        )}
      </header>

      {page.current && !changing && (
        <section aria-labelledby="booked-heading" className="card p-5 shadow-[inset_0_0_0_1px_var(--color-success)] sm:p-7">
          <h2 id="booked-heading" ref={resultRef} tabIndex={-1} className="text-[20px] font-semibold text-[var(--color-text)] outline-none">
            {P.bookedHeading}
          </h2>
          <p className="mt-2 text-[17px] text-[var(--color-text)]">{fill(P.booked, { ...page.current })}</p>
          <Message note={note} />
          {askCancel ? (
            <div className="mt-5 flex flex-wrap items-center gap-3" role="group" aria-labelledby="cancel-ask">
              <p id="cancel-ask" className="w-full text-[15px] text-[var(--color-text)]">
                {P.cancelAsk}
              </p>
              <button type="button" className="btn btn-secondary" onClick={cancel} disabled={pending}>
                {pending ? P.cancelling : P.cancelYes}
              </button>
              <button type="button" className="btn-quiet min-h-11 px-1" onClick={() => setAskCancel(false)} disabled={pending}>
                {P.cancelNo}
              </button>
            </div>
          ) : (
            <div className="mt-5 flex flex-wrap gap-3">
              {page.bookable && (
                <button type="button" className="btn btn-secondary" onClick={() => {
                    setNote(null);
                    setChanging(true);
                  }}>
                  {P.change}
                </button>
              )}
              <button type="button" className="btn-quiet min-h-11 px-1" onClick={() => setAskCancel(true)}>
                {P.cancel}
              </button>
            </div>
          )}
        </section>
      )}

      {!page.current && justCancelled && note && !note.bad && (
        <section aria-labelledby="cancelled-heading" className="card p-5 sm:p-7">
          <h2 id="cancelled-heading" ref={resultRef} tabIndex={-1} className="text-[20px] font-semibold text-[var(--color-text)] outline-none">
            {P.cancelledHeading}
          </h2>
          <Message note={note} />
        </section>
      )}

      {picking && (
        <section aria-labelledby="pick-heading" className="card p-5 sm:p-7">
          <h2 id="pick-heading" className="text-[20px] font-semibold text-[var(--color-text)]">
            {changing ? P.changeHeading : P.time}
          </h2>
          {page.days.length === 0 || !day ? (
            <p className="mt-3 text-[16px] leading-relaxed text-[var(--color-text-muted)]">{P.noSlots}</p>
          ) : (
            <>
              {page.visitTypes.length > 1 && (
                <div className="mt-5" role="group" aria-labelledby="visit-type-label">
                  <p id="visit-type-label" className={LABEL}>
                    {P.visitType}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {page.visitTypes.map((t) => (
                      <button key={t} type="button" aria-pressed={visitType === t} className={choice(visitType === t)} onClick={() => setVisitType(t)}>
                        {t}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-6" role="group" aria-labelledby="day-label">
                <p id="day-label" className={LABEL}>
                  {P.day}
                </p>
                <div className="-mx-1 mt-2 flex snap-x gap-2 overflow-x-auto px-1 pb-2">
                  {page.days.map((d, i) => (
                    <button
                      key={d.date}
                      type="button"
                      aria-pressed={d.date === day.date}
                      aria-label={d.label}
                      className={`${choice(d.date === day.date)} min-w-[72px] shrink-0 snap-start py-2`}
                      onClick={() => {
                        setDayIndex(i);
                        setSlot(null);
                      }}
                    >
                      <span className="block text-[13px]">{d.weekday}</span>
                      <span className="block text-[15px] tabular">{d.short}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-5" role="group" aria-labelledby="time-label">
                <p id="time-label" className={LABEL}>
                  {fill(P.times, { day: day.label })}
                </p>
                <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">
                  {day.slots.map((s) => (
                    <button key={s.start} type="button" aria-pressed={slot?.start === s.start} className={`${choice(slot?.start === s.start)} tabular`} onClick={() => setSlot(s)}>
                      {s.label}
                    </button>
                  ))}
                </div>
                <p className="mt-3 text-[14px] text-[var(--color-text-dim)]">{fill(P.timeZone, { zone: page.zone })}</p>
              </div>
            </>
          )}
          {!slot && <Message note={note} />}
        </section>
      )}

      {picking && slot && day && (
        <section aria-labelledby="confirm-heading" className="card p-5 sm:p-7">
          <h2 id="confirm-heading" ref={confirmRef} tabIndex={-1} className="text-[20px] font-semibold text-[var(--color-text)] outline-none">
            {P.confirmHeading}
          </h2>
          <p className="mt-2 text-[17px] text-[var(--color-text)]">{fill(P.summary, { visitType, day: day.label, time: slot.label })}</p>
          <form onSubmit={book} className="mt-5 grid gap-4" noValidate>
            <label className={LABEL}>
              {P.name}
              <input className="field mt-1 block text-[16px]" name="name" autoComplete="name" required maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className={LABEL}>
              {P.phone}
              <input
                className="field mt-1 block text-[16px]"
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                maxLength={40}
                aria-describedby="phone-hint"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
              <span id="phone-hint" className="mt-1 block text-[13.5px] font-normal text-[var(--color-text-dim)]">
                {P.phoneHint}
              </span>
            </label>
            {smsConsent && <SmsConsentField {...smsConsent} checked={textsOk} onChange={setTextsOk} disabled={pending} />}
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" className="btn btn-primary" disabled={pending}>
                {pending ? P.confirming : P.confirm}
              </button>
              <button type="button" className="btn-quiet min-h-11 px-1" onClick={() => {
                  setSlot(null);
                  setNote(null);
                }} disabled={pending}>
                {P.back}
              </button>
            </div>
          </form>
          <Message note={note} />
        </section>
      )}

      {page.dealerName && <p className="text-[14px] text-[var(--color-text-dim)]">{fill(P.footer, { dealer: page.dealerName })}</p>}
    </div>
  );
}
