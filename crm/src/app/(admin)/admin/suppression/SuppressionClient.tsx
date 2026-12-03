"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import LocalDate from "@/components/admin/LocalDate";
import type { AutomaticBlock, ImportFailure, SuppressionEntry, SuppressionPage } from "@/lib/store/suppression";
import {
  CATEGORY_LABELS,
  countByKind,
  KIND_LABELS,
  MAX_ENTRIES_PER_CALL,
  readSuppressionCsv,
  SUPPRESSION_CATEGORIES,
  SUPPRESSION_KINDS,
  type CsvRead,
  type SuppressionCategory,
  type SuppressionKind,
} from "@/lib/suppression/entries";
import { addSuppressionAction, importSuppressionAction, removeSuppressionAction } from "./actions";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SOURCE_LABEL: Record<SuppressionEntry["source"], string> = { manual: "Added by hand", csv: "Spreadsheet", block: "Blocked lead" };
const PLACEHOLDER: Record<SuppressionKind, string> = { company: "Acme Roofing", domain: "acmeroofing.com", email: "owner@acmeroofing.com" };
const PREVIEW_SKIPS = 20;

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

function takenLine(taken: number | null): string {
  if (!taken) return "";
  return ` ${plural(taken, "queued email was", "queued emails were")} taken off a campaign.`;
}

interface Props {
  page: SuppressionPage;
  automatic: AutomaticBlock[];
  category: SuppressionCategory | null;
  search: string;
}

export default function SuppressionClient({ page, automatic, category, search }: Props) {
  return (
    <div className="max-w-5xl space-y-8">
      <Categories counts={page.counts} />
      <div className="grid gap-8 lg:grid-cols-2">
        <AddOne />
        <Upload />
      </div>
      <EntryList page={page} category={category} search={search} />
      <Automatic blocks={automatic} />
    </div>
  );
}

/** People the CRM already never emails: unsubscribes, bounces and leads marked do-not-contact. */
function Automatic({ blocks }: { blocks: AutomaticBlock[] }) {
  return (
    <section aria-labelledby="auto-heading" className="well px-5 py-5 sm:px-6">
      <h2 id="auto-heading" className="text-[18px] font-medium text-[var(--color-text)]">
        Also never emailed <span className="tabular font-normal text-[var(--color-text-dim)]">· {blocks.length.toLocaleString("en-US")}</span>
      </h2>
      <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">
        People who unsubscribed, whose address bounced, or who asked not to be contacted. The CRM adds them by itself. A lead your
        team blocked can be let back in with Unblock on the lead&apos;s page; an unsubscribe stays.
      </p>
      {blocks.length === 0 ? (
        <p className="mt-4 text-[15px] text-[var(--color-text-dim)]">Nobody yet.</p>
      ) : (
        <ul className="mt-4 divide-y divide-[var(--color-border)]">
          {blocks.map((b) => (
            <li key={b.key} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2.5">
              <span className="min-w-0 text-[15px] text-[var(--color-text)]">
                {b.leadId ? (
                  <Link href={`/admin/leads/${b.leadId}`} className="block underline-offset-4 hover:underline sm:inline">
                    {b.who}
                  </Link>
                ) : (
                  <span className="break-all">{b.who}</span>
                )}
                {b.email && b.email !== b.who ? <span className="block break-all text-[var(--color-text-dim)] sm:ml-2 sm:inline">{b.email}</span> : null}
              </span>
              <span className="text-[14px] text-[var(--color-text-muted)]">
                {b.why}
                {b.since ? (
                  <>
                    {" · "}
                    <LocalDate iso={b.since} options={{ month: "short", day: "numeric", year: "numeric" }} />
                  </>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** What the three lists mean, with how many are on each. */
function Categories({ counts }: { counts: SuppressionPage["counts"] }) {
  return (
    <section aria-labelledby="lists-heading" className="well px-5 py-5 sm:px-6">
      <h2 id="lists-heading" className="text-[15px] text-[var(--color-text-dim)]">
        The three lists
      </h2>
      <ul className="mt-3 grid gap-4 sm:grid-cols-3">
        {SUPPRESSION_CATEGORIES.map((c) => (
          <li key={c}>
            <p className="text-[16px] font-medium text-[var(--color-text)]">
              {CATEGORY_LABELS[c].title} <span className="tabular font-normal text-[var(--color-text-dim)]">· {counts[c].toLocaleString("en-US")}</span>
            </p>
            <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">{CATEGORY_LABELS[c].why}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CategorySelect({ value, onChange, id }: { value: SuppressionCategory; onChange: (c: SuppressionCategory) => void; id: string }) {
  return (
    <select id={id} className="field w-full" value={value} onChange={(e) => onChange(e.target.value as SuppressionCategory)}>
      {SUPPRESSION_CATEGORIES.map((c) => (
        <option key={c} value={c}>
          {CATEGORY_LABELS[c].title}
        </option>
      ))}
    </select>
  );
}

function AddOne() {
  const router = useRouter();
  const [kind, setKind] = useState<SuppressionKind>("company");
  const [text, setText] = useState("");
  const [category, setCategory] = useState<SuppressionCategory>("do_not_contact");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    startTransition(async () => {
      const res = await addSuppressionAction({ kind, text, category, note });
      if (!res.ok) {
        setMessage({ tone: "error", text: res.error ?? "Couldn't add it." });
        return;
      }
      setMessage({
        tone: "ok",
        text: (res.added ? `Added ${text.trim()}.` : `${text.trim()} was already on the list.`) + takenLine(res.taken ?? null),
      });
      setText("");
      setNote("");
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="add-heading" className="card p-5 sm:p-6">
      <h2 id="add-heading" className="text-lg font-semibold text-[var(--color-text)]">
        Add one
      </h2>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <fieldset>
          <legend className="text-[15px] text-[var(--color-text-dim)]">What is it?</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {SUPPRESSION_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={`btn btn-sm ${kind === k ? "btn-primary" : "btn-secondary"}`}
              >
                {KIND_LABELS[k]}
              </button>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="add-text" className="text-[15px] text-[var(--color-text-dim)]">
            {kind === "company" ? "Company name" : kind === "domain" ? "Website" : "Email address"}
          </label>
          <input
            id="add-text"
            className="field mt-1.5 w-full"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={PLACEHOLDER[kind]}
            maxLength={320}
            autoComplete="off"
          />
          {kind === "domain" && (
            <p className="mt-1.5 text-sm text-[var(--color-text-dim)]">Covers every address at that website. Gmail, Yahoo and the like can&apos;t be added this way; add the person&apos;s address instead.</p>
          )}
        </div>
        <div>
          <label htmlFor="add-category" className="text-[15px] text-[var(--color-text-dim)]">
            Which list
          </label>
          <div className="mt-1.5">
            <CategorySelect id="add-category" value={category} onChange={setCategory} />
          </div>
        </div>
        <div>
          <label htmlFor="add-note" className="text-[15px] text-[var(--color-text-dim)]">
            Note (optional)
          </label>
          <input id="add-note" className="field mt-1.5 w-full" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} placeholder="Client since 2021" />
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <button type="submit" className="btn btn-secondary" disabled={pending || !text.trim()}>
            {pending ? "Adding..." : "Add to the list"}
          </button>
          {message && (
            <p role={message.tone === "error" ? "alert" : "status"} className={`text-[15px] ${message.tone === "error" ? "text-[var(--color-hot)]" : "text-[var(--color-text-muted)]"}`}>
              {message.text}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}

interface SaveState {
  done: number;
  total: number;
  saved: number;
  existing: number;
  taken: number | null;
  failures: ImportFailure[];
  error: string | null;
  finished: boolean;
}

function Upload() {
  const router = useRouter();
  const [fileName, setFileName] = useState("");
  const [read, setRead] = useState<CsvRead | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [category, setCategory] = useState<SuppressionCategory>("do_not_contact");
  const [save, setSave] = useState<SaveState | null>(null);
  const [pending, startTransition] = useTransition();

  async function handleFile(file: File | undefined) {
    setError(null);
    setRead(null);
    setSave(null);
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError("That file is over 10 MB. Split it into smaller files.");
      return;
    }
    setFileName(file.name);
    const next = readSuppressionCsv(await file.text());
    if (next.error) {
      setError(next.error);
      return;
    }
    if (next.entries.length === 0) {
      setError("Nothing in that file could be added. Check that it has company, website or email columns with something in them.");
      return;
    }
    setRead(next);
  }

  function handleSave() {
    if (!read) return;
    const entries = read.entries;
    startTransition(async () => {
      const state: SaveState = { done: 0, total: entries.length, saved: 0, existing: 0, taken: 0, failures: [], error: null, finished: false };
      setSave({ ...state });
      for (let i = 0; i < entries.length; i += MAX_ENTRIES_PER_CALL) {
        const part = entries.slice(i, i + MAX_ENTRIES_PER_CALL);
        const res = await importSuppressionAction(part, category).catch(() => ({ ok: false as const, error: "Lost the connection while saving." }));
        if (!res.ok) {
          // What was saved stays saved; say where it stopped.
          state.error = `${res.error} Stopped after ${state.done.toLocaleString("en-US")} of ${state.total.toLocaleString("en-US")}. Upload the same file again to finish; entries already saved are skipped.`;
          break;
        }
        state.done += part.length;
        state.saved += res.result.saved;
        state.existing += res.result.existing;
        state.taken = state.taken === null || res.result.taken === null ? null : state.taken + res.result.taken;
        state.failures.push(...res.result.failures);
        setSave({ ...state });
      }
      state.finished = true;
      setSave({ ...state });
      setRead(null);
      router.refresh();
    });
  }

  const kinds = read ? countByKind(read.entries) : null;
  const ownCategory = read ? read.entries.filter((e) => e.category).length : 0;

  return (
    <section aria-labelledby="upload-heading" className="card p-5 sm:p-6">
      <h2 id="upload-heading" className="text-lg font-semibold text-[var(--color-text)]">
        Upload a spreadsheet
      </h2>
      <p className="mt-2 text-[15px] text-[var(--color-text-muted)]">
        Save the sheet as a CSV file (in Google Sheets: File, Download, CSV). The first row should name the columns. The CRM reads columns called
        Company, Website and Email, and Note if there is one. Each row can add the company, its website and the email address.
      </p>
      <label className="well mt-4 flex cursor-pointer items-center justify-center px-5 py-5 text-[15px] text-[var(--color-text)] transition-colors duration-150 hover:bg-[var(--color-bg-card)] focus-within:ring-2 focus-within:ring-[var(--color-accent)]">
        <span className="font-medium">{fileName || "Choose a CSV file"}</span>
        <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => handleFile(e.target.files?.[0])} disabled={pending} />
      </label>
      {error && (
        <p role="alert" className="mt-3 text-[15px] text-[var(--color-hot)]">
          {error}
        </p>
      )}

      {read && kinds && (
        <div className="mt-5 space-y-4">
          <div>
            <p className="text-[16px] font-medium text-[var(--color-text)]">
              {plural(read.entries.length, "entry", "entries")} from {plural(read.rows, "row")}
            </p>
            <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">
              {plural(kinds.company, "company", "companies")}, {plural(kinds.domain, "website")}, {plural(kinds.email, "email address", "email addresses")}.
              {read.duplicates > 0 && ` ${plural(read.duplicates, "repeat")} in the file counted once.`}
            </p>
          </div>

          {(read.skipped.length > 0 || read.notes.length > 0) && (
            <details className="well px-4 py-3">
              <summary className="cursor-pointer text-[15px] text-[var(--color-text)]">
                {read.skipped.length > 0 && `${plural(read.skipped.length, "row")} skipped`}
                {read.skipped.length > 0 && read.notes.length > 0 && ", "}
                {read.notes.length > 0 && `${plural(read.notes.length, "row")} partly used`}
              </summary>
              <ul className="mt-2 max-h-60 space-y-1.5 overflow-y-auto text-[14px] text-[var(--color-text-muted)]">
                {[...read.skipped.map((s) => ({ ...s, skipped: true })), ...read.notes.map((s) => ({ ...s, skipped: false }))]
                  .slice(0, PREVIEW_SKIPS * 2)
                  .map((s) => (
                    <li key={`${s.skipped}-${s.row}`}>
                      <span className="tabular text-[var(--color-text-dim)]">Row {s.row}</span> {s.text && <span>({s.text})</span>}: {s.skipped ? "skipped, " : ""}
                      {s.why}
                    </li>
                  ))}
              </ul>
            </details>
          )}

          <div>
            <label htmlFor="upload-category" className="text-[15px] text-[var(--color-text-dim)]">
              Which list do these go on?
            </label>
            <div className="mt-1.5">
              <CategorySelect id="upload-category" value={category} onChange={setCategory} />
            </div>
            <p className="mt-1.5 text-sm text-[var(--color-text-dim)]">
              {CATEGORY_LABELS[category].why}
              {ownCategory > 0 && ` ${plural(ownCategory, "entry", "entries")} name their own list in the file's Category column and keep it.`}
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button type="button" className="btn btn-primary" onClick={handleSave} disabled={pending}>
              Save {plural(read.entries.length, "entry", "entries")}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => handleFile(undefined).then(() => setFileName(""))} disabled={pending}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {save && (
        <div role="status" className="mt-5 space-y-2 text-[15px]">
          {!save.finished && (
            <p className="text-[var(--color-text-muted)]">
              Saving {save.done.toLocaleString("en-US")} of {save.total.toLocaleString("en-US")}...
            </p>
          )}
          {save.finished && (
            <p className="text-[var(--color-text)]">
              Saved {plural(save.saved, "entry", "entries")}.
              {save.existing > 0 && ` ${plural(save.existing, "was", "were")} already on the list.`}
              {takenLine(save.taken)}
            </p>
          )}
          {save.error && <p className="text-[var(--color-hot)]">{save.error}</p>}
          {save.failures.length > 0 && (
            <div>
              <p className="text-[var(--color-hot)]">These weren&apos;t saved:</p>
              <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto text-[14px] text-[var(--color-text-muted)]">
                {save.failures.map((f, i) => (
                  <li key={i}>
                    {f.what}: {f.why}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function EntryList({ page, category, search }: Omit<Props, "automatic">) {
  const router = useRouter();
  const [query, setQuery] = useState(search);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const total = SUPPRESSION_CATEGORIES.reduce((n, c) => n + page.counts[c], 0);

  const href = (next: { category?: SuppressionCategory | null; q?: string }) => {
    const params = new URLSearchParams();
    const c = next.category === undefined ? category : next.category;
    const q = next.q === undefined ? search : next.q;
    if (c) params.set("category", c);
    if (q.trim()) params.set("q", q.trim());
    const s = params.toString();
    return `/admin/suppression${s ? `?${s}` : ""}`;
  };

  function remove(entry: SuppressionEntry) {
    if (!window.confirm(`Take ${entry.label} off the list? The CRM will be able to email them again.`)) return;
    setError(null);
    setRemoving(entry.id);
    startTransition(async () => {
      const res = await removeSuppressionAction(entry.id);
      setRemoving(null);
      if (!res.ok) setError(res.error ?? "Couldn't remove it.");
      else router.refresh();
    });
  }

  const chips: { key: SuppressionCategory | null; label: string; n: number }[] = [
    { key: null, label: "All", n: total },
    ...SUPPRESSION_CATEGORIES.map((c) => ({ key: c, label: CATEGORY_LABELS[c].title, n: page.counts[c] })),
  ];

  return (
    <section aria-labelledby="list-heading" className="card">
      <div className="flex flex-col gap-4 border-b border-[var(--color-border)] px-5 py-5 sm:px-6">
        <h2 id="list-heading" className="text-lg font-semibold text-[var(--color-text)]">
          On the list
        </h2>
        <nav aria-label="Filter by list" className="flex flex-wrap gap-2">
          {chips.map((c) => (
            <Link
              key={c.label}
              href={href({ category: c.key })}
              aria-current={category === c.key ? "page" : undefined}
              className={`btn btn-sm ${category === c.key ? "btn-primary" : "btn-secondary"}`}
            >
              {c.label} <span className="tabular opacity-70">{c.n.toLocaleString("en-US")}</span>
            </Link>
          ))}
        </nav>
        <form
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            router.push(href({ q: query }));
          }}
          className="flex gap-2"
        >
          <label htmlFor="list-search" className="sr-only">
            Search the list
          </label>
          <input
            id="list-search"
            className="field min-w-0 flex-1"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search a company, website or email"
            type="search"
          />
          <button type="submit" className="btn btn-secondary">
            Search
          </button>
        </form>
        {error && (
          <p role="alert" className="text-[15px] text-[var(--color-hot)]">
            {error}
          </p>
        )}
      </div>

      {page.entries.length === 0 ? (
        <p className="px-5 py-8 text-[15px] text-[var(--color-text-muted)] sm:px-6">
          {search || category ? "Nothing on the list matches that." : "Nothing on the list yet. Add one above, or upload a spreadsheet."}
        </p>
      ) : (
        <>
          <div className="hidden grid-cols-[minmax(0,2fr)_6rem_minmax(0,1.3fr)_minmax(0,1.5fr)_7rem_2.5rem] gap-4 border-b border-[var(--color-border)] px-6 py-2.5 text-sm text-[var(--color-text-dim)] md:grid">
            <span>Name</span>
            <span>Kind</span>
            <span>List</span>
            <span>Note</span>
            <span>Added</span>
            <span className="sr-only">Remove</span>
          </div>
          <ul>
            {page.entries.map((e) => (
              <li
                key={e.id}
                className="grid grid-cols-[minmax(0,1fr)_2.5rem] gap-x-4 gap-y-1 border-b border-[var(--color-border)] px-5 py-3.5 last:border-0 sm:px-6 md:grid-cols-[minmax(0,2fr)_6rem_minmax(0,1.3fr)_minmax(0,1.5fr)_7rem_2.5rem] md:items-center"
              >
                <div className="min-w-0">
                  <p className="truncate text-[15px] font-medium text-[var(--color-text)]" title={e.label}>
                    {e.label}
                  </p>
                  <p className="truncate text-sm text-[var(--color-text-dim)]">{SOURCE_LABEL[e.source]}</p>
                </div>
                <span className="order-3 col-span-2 text-sm text-[var(--color-text-muted)] md:order-none md:col-span-1 md:text-[15px]">
                  <span className="md:hidden">{KIND_LABELS[e.kind]} · {CATEGORY_LABELS[e.category].title}</span>
                  <span className="hidden md:inline">{KIND_LABELS[e.kind]}</span>
                </span>
                <span className="hidden text-[15px] text-[var(--color-text-muted)] md:inline">{CATEGORY_LABELS[e.category].title}</span>
                <span className="order-4 col-span-2 truncate text-sm text-[var(--color-text-muted)] md:order-none md:col-span-1 md:text-[15px]" title={e.note}>
                  {e.note}
                </span>
                <span className="order-5 col-span-2 text-sm text-[var(--color-text-dim)] md:order-none md:col-span-1 md:text-[15px]">
                  <LocalDate iso={e.createdAt} options={{ month: "short", day: "numeric", year: "numeric" }} />
                </span>
                <button
                  type="button"
                  onClick={() => remove(e)}
                  disabled={removing === e.id}
                  aria-label={`Remove ${e.label}`}
                  className="order-2 flex h-9 w-9 items-center justify-center self-start rounded-[var(--radius-sm)] text-[var(--color-text-dim)] transition-colors duration-150 hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-hot)] disabled:opacity-50 md:order-none md:self-center"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                    <path d="M4 4l8 8M12 4l-8 8" />
                  </svg>
                </button>
              </li>
            ))}
          </ul>
          {page.matching > page.entries.length && (
            <p className="border-t border-[var(--color-border)] px-5 py-3 text-sm text-[var(--color-text-dim)] sm:px-6">
              Showing the newest {page.entries.length.toLocaleString("en-US")} of {page.matching.toLocaleString("en-US")}. Search to find a particular one.
            </p>
          )}
        </>
      )}
    </section>
  );
}
