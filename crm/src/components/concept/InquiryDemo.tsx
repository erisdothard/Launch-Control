"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { InquiryField, SiteContent } from "@/lib/proposals/schema";
import { fillReply } from "@/lib/proposals/schema";
import { CONCEPT_COPY, fill } from "@/lib/proposals/copy";

// The system being sold, working on the concept page: an inquiry form with its own fields per path,
// the instant reply it gets, then the booking link. Everything stays in this browser tab. Nothing is
// sent and nothing is stored; the panel says so.

type Inquiry = SiteContent["inquiry"];
type Step = "form" | "reply" | "booking" | "booked";

const C = CONCEPT_COPY;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DEMO_TIMES = ["10:00 AM", "11:30 AM", "2:00 PM", "3:30 PM"];

function nextDays(count: number): { key: string; label: string }[] {
  const out: { key: string; label: string }[] = [];
  const d = new Date();
  while (out.length < count) {
    d.setDate(d.getDate() + 1);
    if (d.getDay() === 0) continue;
    out.push({ key: d.toDateString(), label: d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) });
  }
  return out;
}

function Control({ field, invalid }: { field: InquiryField; invalid: boolean }) {
  const id = `inq-${field.id}`;
  const common = { id, name: field.id, "aria-invalid": invalid || undefined, "aria-describedby": invalid ? `${id}-error` : undefined, className: "lc-control" };
  if (field.kind === "textarea") return <textarea {...common} />;
  if (field.kind === "select")
    return (
      <select {...common} defaultValue="">
        <option value="" disabled>
          {C.choose}
        </option>
        {field.options.map((o) => (
          <option key={o}>{o}</option>
        ))}
      </select>
    );
  return <input {...common} type={field.kind} autoComplete={field.kind === "email" ? "email" : field.kind === "tel" ? "tel" : "off"} />;
}

/**
 * Which fields span both columns: textareas always, and a short field that would otherwise sit
 * alone in a row (its neighbour is a textarea or there is none), so no row has an empty half.
 */
function wideFields(fields: readonly InquiryField[]): boolean[] {
  let col = 0;
  return fields.map((f, i) => {
    if (f.kind === "textarea") {
      col = 0;
      return true;
    }
    if (col === 1) {
      col = 0;
      return false;
    }
    const next = fields[i + 1];
    if (next && next.kind !== "textarea") {
      col = 1;
      return false;
    }
    return true;
  });
}

function FieldRow({ field, error, wide }: { field: InquiryField; error?: string; wide: boolean }) {
  return (
    <div className={`flex flex-col gap-2 ${wide ? "sm:col-span-2" : ""}`}>
      <label htmlFor={`inq-${field.id}`} className="lc-label opacity-80">
        {field.label}
      </label>
      <Control field={field} invalid={Boolean(error)} />
      {error ? (
        <p id={`inq-${field.id}-error`} className="lc-caption font-medium">
          {error}
        </p>
      ) : null}
    </div>
  );
}

const nameField: InquiryField = { id: "name", label: C.form.name, kind: "text", options: [], required: true };
const emailField: InquiryField = { id: "email", label: C.form.email, kind: "email", options: [], required: true };

interface InquiryDemoProps {
  inquiry: Inquiry;
  brandName: string;
}

export default function InquiryDemo({ inquiry, brandName }: InquiryDemoProps) {
  const [pathId, setPathId] = useState(inquiry.paths[0].id);
  const [step, setStep] = useState<Step>("form");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [who, setWho] = useState("");
  const [visitType, setVisitType] = useState(inquiry.booking.visitTypes[0]);
  const [days, setDays] = useState<{ key: string; label: string }[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [time, setTime] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const path = inquiry.paths.find((p) => p.id === pathId) ?? inquiry.paths[0];

  // Buttons elsewhere on the page link to #inquire-<path>: open the form on that path.
  useEffect(() => {
    const pick = () => {
      const m = /^#inquire-([a-z0-9-]+)$/.exec(window.location.hash);
      if (!m || !inquiry.paths.some((p) => p.id === m[1])) return;
      setPathId(m[1]);
      setStep("form");
      document.getElementById("inquire")?.scrollIntoView({ block: "start" });
    };
    pick();
    window.addEventListener("hashchange", pick);
    return () => window.removeEventListener("hashchange", pick);
  }, [inquiry.paths]);

  const go = (next: Step) => {
    setStep(next);
    top.current?.scrollIntoView({ block: "nearest" });
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const found: Record<string, string> = {};
    for (const f of [nameField, emailField, ...path.fields]) {
      const v = String(data.get(f.id) ?? "").trim();
      if ((f.required || f === nameField || f === emailField) && !v) found[f.id] = C.form.required;
      else if (f.kind === "email" && v && !EMAIL.test(v)) found[f.id] = C.form.emailInvalid;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setWho(String(data.get("name") ?? "").trim().split(/\s+/)[0] ?? "");
    go("reply");
  };

  const restart = () => {
    setErrors({});
    setDay(null);
    setTime(null);
    go("form");
  };

  return (
    <div ref={top} className="scroll-mt-24">
      <p className="lc-label mb-6 inline-flex items-center gap-2 border border-current px-3 py-1.5">
        <span aria-hidden="true" className="h-2 w-2 bg-current" />
        {C.demoLabel}
      </p>

      {step === "form" && (
        <form onSubmit={onSubmit} noValidate className="lc-reveal grid grid-cols-1 gap-6 sm:grid-cols-2">
          <fieldset className="m-0 border-0 p-0 sm:col-span-2">
            <legend className="lc-label mb-3 opacity-80">{C.form.pathLabel}</legend>
            <div className="flex flex-wrap gap-3">
              {inquiry.paths.map((p) => (
                <button key={p.id} type="button" className="lc-chip" aria-pressed={p.id === path.id} onClick={() => setPathId(p.id)}>
                  {p.label}
                </button>
              ))}
            </div>
            {path.intro ? <p className="mt-4 max-w-[56ch] opacity-85">{path.intro}</p> : null}
          </fieldset>
          <FieldRow field={nameField} error={errors.name} wide={false} />
          <FieldRow field={emailField} error={errors.email} wide={false} />
          {path.fields.map((f, i) => (
            <FieldRow key={`${path.id}-${f.id}`} field={f} error={errors[f.id]} wide={wideFields(path.fields)[i]} />
          ))}
          <div className="sm:col-span-2">
            <button type="submit" className="lc-btn lc-btn-inverse">
              {C.form.submit}
            </button>
          </div>
        </form>
      )}

      {step === "reply" && (
        <div className="lc-reveal flex flex-col gap-6">
          <p className="lc-label">{C.reply.label}</p>
          <p className="max-w-[52ch] opacity-85">{C.reply.note}</p>
          <article className="border border-[var(--lc-border)] bg-[var(--lc-surface)] text-[var(--lc-text)]">
            <dl className="m-0 grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-2 border-b border-[var(--lc-border)] px-5 py-4 text-[0.95rem]">
              <dt className="lc-label text-[var(--lc-subtle)]">{C.reply.from}</dt>
              <dd className="m-0">{brandName}</dd>
              <dt className="lc-label text-[var(--lc-subtle)]">{C.reply.subject}</dt>
              <dd className="m-0 font-semibold">{fillReply(inquiry.reply.subject, { name: who, path: path.label })}</dd>
            </dl>
            <div className="whitespace-pre-line px-5 py-5 text-[1rem] leading-relaxed text-[var(--lc-muted)]">
              {fillReply(inquiry.reply.body, { name: who, path: path.label })}
            </div>
            <div className="px-5 pb-5">
              <button
                type="button"
                className="lc-btn lc-btn-primary"
                onClick={() => {
                  setDays(nextDays(5));
                  go("booking");
                }}
              >
                {C.reply.bookCta}
              </button>
            </div>
          </article>
        </div>
      )}

      {step === "booking" && (
        <div className="lc-reveal flex flex-col gap-6">
          <p className="lc-label">{C.booking.label}</p>
          <div>
            <h3 className="lc-title !text-[var(--lc-on-panel)]">{inquiry.booking.title}</h3>
            {inquiry.booking.body ? <p className="mt-3 max-w-[52ch] opacity-85">{inquiry.booking.body}</p> : null}
          </div>
          <fieldset className="m-0 border-0 p-0">
            <legend className="lc-label mb-3 opacity-80">{C.booking.visitType}</legend>
            <div className="flex flex-wrap gap-3">
              {inquiry.booking.visitTypes.map((v) => (
                <button key={v} type="button" className="lc-chip" aria-pressed={v === visitType} onClick={() => setVisitType(v)}>
                  {v}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="m-0 border-0 p-0">
            <legend className="lc-label mb-3 opacity-80">{C.booking.day}</legend>
            <div className="flex flex-wrap gap-3">
              {days.map((d) => (
                <button key={d.key} type="button" className="lc-chip" aria-pressed={d.key === day} onClick={() => setDay(d.key)}>
                  {d.label}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="m-0 border-0 p-0">
            <legend className="lc-label mb-3 opacity-80">{C.booking.time}</legend>
            <div className="flex flex-wrap gap-3">
              {DEMO_TIMES.map((t) => (
                <button key={t} type="button" className="lc-chip" aria-pressed={t === time} onClick={() => setTime(t)}>
                  {t}
                </button>
              ))}
            </div>
          </fieldset>
          <div>
            <button type="button" className="lc-btn lc-btn-inverse" disabled={!day || !time} onClick={() => go("booked")}>
              {C.booking.confirm}
            </button>
          </div>
        </div>
      )}

      {step === "booked" && (
        <div role="status" className="lc-reveal flex flex-col gap-6">
          <p className="lc-signage text-[1.1rem]">{C.booking.booked}</p>
          <p className="lc-title !text-[var(--lc-on-panel)]">
            {visitType} · {days.find((d) => d.key === day)?.label} · {time}
          </p>
          <hr aria-hidden="true" className="m-0 border-0 border-t border-current opacity-40" />
          <p className="max-w-[52ch] opacity-85">{fill(C.booking.bookedNote, { name: brandName })}</p>
          <div>
            <button type="button" className="lc-btn lc-btn-inverse" onClick={restart}>
              {C.booking.again}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** The full-bleed brand panel the demo sits on (web sections/Book.tsx): ≤ one primary action. */
export function InquiryPanel({ inquiry, brandName }: InquiryDemoProps) {
  return (
    <section id="inquire" aria-labelledby="inquire-title" className="scroll-mt-16 bg-[var(--lc-panel)] text-[var(--lc-on-panel)]">
      {/* Head and the CRM's flow side by side, then the demo across the full width: a form beside a short
          head leaves a tall empty column. */}
      <div className="mx-auto grid max-w-[75rem] grid-cols-1 gap-12 px-6 py-16 lg:grid-cols-12 lg:px-12 lg:py-20">
        <div className="flex flex-col gap-6 lg:col-span-5">
          <h2 id="inquire-title" className="lc-display !text-[var(--lc-on-panel)]">
            {inquiry.title}
          </h2>
          {inquiry.body ? <p className="lc-lead max-w-[44ch] opacity-85">{inquiry.body}</p> : null}
        </div>
        <div className="lg:col-span-7">
          <ol className="m-0 list-none border-t border-current p-0">
            {CONCEPT_COPY.inquirySteps.map((step, i) => (
              <li key={step} className="grid grid-cols-[2.5rem_1fr] items-baseline gap-3 border-b border-current py-4">
                <span className="lc-label tabular-nums">{String(i + 1).padStart(2, "0")}</span>
                <span className="max-w-[40ch]">{fill(step, { name: brandName })}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="lg:col-span-12 lg:border-t lg:border-current lg:pt-12">
          <InquiryDemo inquiry={inquiry} brandName={brandName} />
        </div>
      </div>
    </section>
  );
}
