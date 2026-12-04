"use client";

// The Training page (Max's Explee list, section 7): a section per kind of training, each with its
// entries as text blocks and an add/edit form in place. "Previously approved emails" lists the
// approved and sent campaign emails; a star copies one into the good examples.

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import LocalDate from "@/components/admin/LocalDate";
import type { ApprovedEmail, TrainingItem } from "@/lib/store/training";
import {
  EXAMPLE_KINDS,
  KIND_LABELS,
  MAX_BODY,
  MAX_INDUSTRY,
  MAX_NOTE,
  MAX_TITLE,
  SECTION_INFO,
  TRAINING_SECTIONS,
  type ExampleKind,
  type TrainingSection,
} from "@/lib/training/sections";
import { addTrainingAction, deleteTrainingAction, starApprovedAction, updateTrainingAction } from "./actions";

const SOURCE_LABEL: Record<TrainingItem["source"], string> = {
  manual: "",
  seed: "From Max's examples",
  correction: "From a rewrite note",
  approved_email: "Starred approved email",
};
/** Bodies longer than this many lines show folded until opened. */
const FOLD_LINES = 8;
/** Where "Previously approved emails" sits among the sections. */
const APPROVED_AFTER: TrainingSection = "bad_example";

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

interface Props {
  items: TrainingItem[];
  approved: ApprovedEmail[];
}

export default function TrainingClient({ items, approved }: Props) {
  const bySection = (s: TrainingSection) => items.filter((i) => i.section === s);
  return (
    <div className="max-w-4xl space-y-8">
      <nav aria-label="Training sections">
        <ul className="flex flex-wrap gap-2">
          {TRAINING_SECTIONS.map((s) => (
            <li key={s}>
              <a href={`#${s}`} className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-bg-card)] px-4 text-[15px] text-[var(--color-text)] shadow-[inset_0_0_0_1px_var(--color-border-bright),var(--shadow-1)] hover:shadow-[inset_0_0_0_1px_var(--color-steel),var(--shadow-1)]">
                {SECTION_INFO[s].title} <span className="tabular text-[14px] font-semibold text-[var(--color-text-dim)]">{bySection(s).length}</span>
              </a>
            </li>
          ))}
          <li>
            <a href="#approved" className="inline-flex h-10 items-center gap-2 rounded-[var(--radius-pill)] bg-[var(--color-bg-card)] px-4 text-[15px] text-[var(--color-text)] shadow-[inset_0_0_0_1px_var(--color-border-bright),var(--shadow-1)] hover:shadow-[inset_0_0_0_1px_var(--color-steel),var(--shadow-1)]">
              Previously approved emails <span className="tabular text-[14px] font-semibold text-[var(--color-text-dim)]">{approved.length}</span>
            </a>
          </li>
        </ul>
      </nav>
      {TRAINING_SECTIONS.map((s) => (
        <div key={s} className="space-y-8">
          <Section section={s} items={bySection(s)} />
          {s === APPROVED_AFTER && <Approved emails={approved} />}
        </div>
      ))}
    </div>
  );
}

function Section({ section, items }: { section: TrainingSection; items: TrainingItem[] }) {
  const info = SECTION_INFO[section];
  const [adding, setAdding] = useState(false);
  return (
    <section id={section} aria-labelledby={`${section}-heading`} className="card scroll-mt-6 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={`${section}-heading`} className="text-lg font-semibold text-[var(--color-text)]">
            {info.title} <span className="tabular text-[15px] font-normal text-[var(--color-text-dim)]">· {items.length}</span>
          </h2>
          <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">
            {info.why}
            {section === "voice" && (
              <>
                {" "}
                <Link href="/admin/settings" className="underline underline-offset-4">
                  Open Settings
                </Link>
              </>
            )}
          </p>
        </div>
        {!adding && (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAdding(true)}>
            Add
          </button>
        )}
      </div>
      {adding && (
        <div className="mt-4">
          <EntryForm section={section} onDone={() => setAdding(false)} />
        </div>
      )}
      {items.length === 0 ? (
        !adding && <p className="mt-4 text-[15px] text-[var(--color-text-dim)]">Nothing here yet.</p>
      ) : info.short ? (
        <ul className="mt-4 flex flex-wrap gap-2">
          {items.map((i) => (
            <ShortEntry key={i.id} item={i} />
          ))}
        </ul>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--color-border)]">
          {items.map((i) => (
            <Entry key={i.id} item={i} />
          ))}
        </ul>
      )}
    </section>
  );
}

function useDelete(id: string) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  function remove(what: string) {
    if (!window.confirm(`Delete ${what}? The AI stops using it on the next email it writes.`)) return;
    setError("");
    start(async () => {
      const res = await deleteTrainingAction(id);
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }
  return { pending, error, remove };
}

function ShortEntry({ item }: { item: TrainingItem }) {
  const { pending, error, remove } = useDelete(item.id);
  return (
    <li className="flex items-center gap-1.5 rounded-full border border-[var(--color-border)] py-1 pl-3 pr-1.5 text-[15px] text-[var(--color-text)]" title={item.note || undefined}>
      <span className="break-all">{item.body}</span>
      <button type="button" className="btn-quiet px-1.5 text-[15px]" aria-label={`Delete “${item.body}”`} disabled={pending} onClick={() => remove(`“${item.body}”`)}>
        ×
      </button>
      {error && (
        <span role="alert" className="text-sm text-[var(--color-hot)]">
          {error}
        </span>
      )}
    </li>
  );
}

function Entry({ item }: { item: TrainingItem }) {
  const info = SECTION_INFO[item.section];
  const [editing, setEditing] = useState(false);
  const { pending, error, remove } = useDelete(item.id);
  if (editing) {
    return (
      <li className="py-4">
        <EntryForm section={item.section} item={item} onDone={() => setEditing(false)} />
      </li>
    );
  }
  const tags = [item.kind ? KIND_LABELS[item.kind] : "", item.industry, SOURCE_LABEL[item.source]].filter(Boolean);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 text-[16px] font-medium text-[var(--color-text)]">{item.title || (info.titleLabel ? "Untitled" : "")}</p>
        <div className="flex shrink-0 gap-2">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button type="button" className="btn btn-secondary btn-sm text-[var(--color-hot)]" disabled={pending} onClick={() => remove(item.title ? `“${item.title}”` : "this entry")}>
            Delete
          </button>
        </div>
      </div>
      {tags.length > 0 && <p className="mt-0.5 text-sm text-[var(--color-text-dim)]">{tags.join(" · ")}</p>}
      <Folded text={item.body} />
      {item.note && <p className="mt-2 text-[15px] text-[var(--color-text-muted)]">Note: {item.note}</p>}
      {error && (
        <p role="alert" className="mt-2 text-[15px] text-[var(--color-hot)]">
          {error}
        </p>
      )}
    </li>
  );
}

function Folded({ text }: { text: string }) {
  const lines = text.split("\n");
  const long = lines.length > FOLD_LINES || text.length > 900;
  const [open, setOpen] = useState(false);
  const shown = !long || open ? text : `${lines.slice(0, FOLD_LINES).join("\n").slice(0, 900).trimEnd()}…`;
  return (
    <div className="mt-2">
      <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-[var(--color-text)]">{shown}</p>
      {long && (
        <button type="button" className="btn-quiet mt-1 text-[15px]" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? "Show less" : "Show all"}
        </button>
      )}
    </div>
  );
}

function EntryForm({ section, item, onDone }: { section: TrainingSection; item?: TrainingItem; onDone: () => void }) {
  const info = SECTION_INFO[section];
  const router = useRouter();
  const [title, setTitle] = useState(item?.title ?? "");
  const [body, setBody] = useState(item?.body ?? "");
  const [note, setNote] = useState(item?.note ?? "");
  const [kind, setKind] = useState<ExampleKind>(item?.kind ?? "first_email");
  const [industry, setIndustry] = useState(item?.industry ?? "");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const id = item?.id ?? `new-${section}`;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    const input = { section, title, body, note, kind: info.example ? kind : null, industry };
    start(async () => {
      const res = item ? await updateTrainingAction(item.id, input) : await addTrainingAction(input);
      if (!res.ok) return setError(res.error);
      onDone();
      router.refresh();
    });
  }

  return (
    <form onSubmit={submit} className="well space-y-4 px-4 py-4 sm:px-5">
      {info.titleLabel && (
        <div>
          <label htmlFor={`${id}-title`} className="text-[15px] text-[var(--color-text-dim)]">
            {info.titleLabel} {section === "objection" ? "" : "(optional)"}
          </label>
          <input id={`${id}-title`} className="field mt-1.5 w-full" value={title} maxLength={MAX_TITLE} onChange={(e) => setTitle(e.target.value)} autoComplete="off" />
        </div>
      )}
      {info.example && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-kind`} className="text-[15px] text-[var(--color-text-dim)]">
              Kind of email
            </label>
            <select id={`${id}-kind`} className="field mt-1.5 w-full" value={kind} onChange={(e) => setKind(e.target.value as ExampleKind)}>
              {EXAMPLE_KINDS.map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor={`${id}-industry`} className="text-[15px] text-[var(--color-text-dim)]">
              Industry (optional)
            </label>
            <input
              id={`${id}-industry`}
              className="field mt-1.5 w-full"
              value={industry}
              maxLength={MAX_INDUSTRY}
              placeholder="karting, racing school"
              onChange={(e) => setIndustry(e.target.value)}
              autoComplete="off"
            />
          </div>
        </div>
      )}
      <div>
        <label htmlFor={`${id}-body`} className="text-[15px] text-[var(--color-text-dim)]">
          {info.bodyLabel}
        </label>
        {info.short ? (
          <input id={`${id}-body`} className="field mt-1.5 w-full" value={body} maxLength={200} placeholder={info.placeholder} onChange={(e) => setBody(e.target.value)} autoComplete="off" />
        ) : (
          <textarea
            id={`${id}-body`}
            className="field mt-1.5 min-h-40 w-full"
            value={body}
            maxLength={MAX_BODY}
            placeholder={info.placeholder}
            onChange={(e) => setBody(e.target.value)}
          />
        )}
      </div>
      <div>
        <label htmlFor={`${id}-note`} className="text-[15px] text-[var(--color-text-dim)]">
          {info.example ? "Why it's good or bad (optional)" : "Note (optional)"}
        </label>
        <input id={`${id}-note`} className="field mt-1.5 w-full" value={note} maxLength={MAX_NOTE} onChange={(e) => setNote(e.target.value)} autoComplete="off" />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <button type="submit" className="btn btn-secondary" disabled={pending || !body.trim()}>
          {pending ? "Saving..." : item ? "Save" : "Add"}
        </button>
        <button type="button" className="btn-quiet text-[15px]" onClick={onDone}>
          Cancel
        </button>
        {error && (
          <p role="alert" className="text-[15px] text-[var(--color-hot)]">
            {error}
          </p>
        )}
      </div>
    </form>
  );
}

function Approved({ emails }: { emails: ApprovedEmail[] }) {
  const starred = emails.filter((e) => e.starredId).length;
  return (
    <section id="approved" aria-labelledby="approved-heading" className="card scroll-mt-6 p-5 sm:p-6">
      <h2 id="approved-heading" className="text-lg font-semibold text-[var(--color-text)]">
        Previously approved emails <span className="tabular text-[15px] font-normal text-[var(--color-text-dim)]">· {emails.length}</span>
      </h2>
      <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">
        Campaign emails your team approved or sent, newest first. Star the best ones and the AI learns from them as good examples
        {starred ? ` (${plural(starred, "starred")} here)` : ""}.
      </p>
      {emails.length === 0 ? (
        <p className="mt-4 text-[15px] text-[var(--color-text-dim)]">None yet. They show here once a campaign email is approved.</p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--color-border)]">
          {emails.map((e) => (
            <ApprovedRow key={e.id} email={e} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ApprovedRow({ email }: { email: ApprovedEmail }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const on = Boolean(email.starredId);

  function toggle() {
    setError("");
    start(async () => {
      const res = await starApprovedAction(email.id, !on);
      if (!res.ok) setError(res.error);
      else router.refresh();
    });
  }

  return (
    <li className="py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <p className="text-[16px] font-medium text-[var(--color-text)]">{email.subject || "(no subject)"}</p>
          <p className="text-sm text-[var(--color-text-dim)]">
            {email.company || email.to} · {email.state === "sent" ? "Sent" : "Approved"}{" "}
            <LocalDate iso={email.at} options={{ month: "short", day: "numeric", year: "numeric" }} />
            {email.step > 1 ? ` · follow-up ${email.step - 1}` : ""} ·{" "}
            <Link href={`/admin/campaigns/${email.campaignId}`} className="underline underline-offset-4">
              Campaign
            </Link>
          </p>
        </div>
        <button
          type="button"
          className={`btn btn-sm shrink-0 ${on ? "btn-primary" : "btn-secondary"}`}
          aria-pressed={on}
          disabled={pending}
          onClick={toggle}
        >
          {on ? "★ Good example" : "☆ Star as good example"}
        </button>
      </div>
      <Folded text={email.body} />
      {error && (
        <p role="alert" className="mt-2 text-[15px] text-[var(--color-hot)]">
          {error}
        </p>
      )}
    </li>
  );
}
