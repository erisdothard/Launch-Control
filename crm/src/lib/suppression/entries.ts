// The suppression list's entries, before they reach the database. Pure, so the browser can read a
// CSV and show what it will save, and the server can build the entries a Block writes.
// The database normalises every value again in a trigger (suppression_list_normalise, migration
// 20261203000001) and refuses a bad email or a shared mail provider's domain with an error. These
// mirror its rules so one bad row never fails a whole batch.
import { parseCsv } from "@/lib/leads/csv";

export const SUPPRESSION_KINDS = ["company", "domain", "email"] as const;
export type SuppressionKind = (typeof SUPPRESSION_KINDS)[number];

export const SUPPRESSION_CATEGORIES = ["do_not_contact", "existing_relationship", "contacted_before"] as const;
export type SuppressionCategory = (typeof SUPPRESSION_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<SuppressionCategory, { title: string; why: string }> = {
  do_not_contact: {
    title: "Do not contact",
    why: "Never email them, not even a follow-up or a reply from a campaign.",
  },
  existing_relationship: {
    title: "Existing relationship",
    why: "A client, partner or someone you already talk to. Never sent a cold first email; you can still write to them yourself.",
  },
  contacted_before: {
    title: "Contacted before",
    why: "An old prospect. Never sent a first email as if they were new; you can still write to them yourself.",
  },
};

export const KIND_LABELS: Record<SuppressionKind, string> = {
  company: "Company",
  domain: "Website",
  email: "Email",
};

export function isSuppressionKind(v: unknown): v is SuppressionKind {
  return typeof v === "string" && (SUPPRESSION_KINDS as readonly string[]).includes(v);
}

export function isSuppressionCategory(v: unknown): v is SuppressionCategory {
  return typeof v === "string" && (SUPPRESSION_CATEGORIES as readonly string[]).includes(v);
}

/** Shared mailbox providers (public.is_free_mail_domain). An address there says nothing about the company. */
export const FREE_MAIL_DOMAINS = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "hotmail.com", "outlook.com", "live.com",
  "msn.com", "aol.com", "icloud.com", "me.com", "mac.com", "proton.me", "protonmail.com", "gmx.com",
  "mail.com", "comcast.net", "att.net", "sbcglobal.net", "verizon.net", "cox.net", "charter.net",
]);

export function isFreeMailDomain(domain: string | null | undefined): boolean {
  return FREE_MAIL_DOMAINS.has((domain ?? "").toLowerCase());
}

/** "https://www.Acme.com/about?x=1" -> "acme.com" (public.norm_domain, plus the query string). */
export function normDomain(value: string | null | undefined): string | null {
  let d = (value ?? "").trim().toLowerCase().replace(/^[a-z]+:\/\//, "");
  d = d.split("/")[0].split(/[?#]/)[0];
  d = d.split("@").pop() ?? "";
  d = d.replace(/^www\./, "");
  return d || null;
}

/** The domain of an address, or null. */
export function emailDomain(address: string | null | undefined): string | null {
  const a = (address ?? "").trim();
  return a.includes("@") ? normDomain(a.split("@")[1]) : null;
}

/** "The Acme Co., LLC" -> "acme" (public.norm_company). */
export function normCompany(name: string | null | undefined): string | null {
  const n = (name ?? "")
    .toLowerCase()
    .replace(/\b(llc|l\.l\.c|inc|incorporated|ltd|limited|co|corp|corporation|company|the)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, "");
  return n || null;
}

const EMAIL = /^[^@\s<>,]+@[^@\s<>,]+\.[^@\s<>,]+$/;

export function normEmail(value: string | null | undefined): string | null {
  const e = (value ?? "").trim().toLowerCase().replace(/^mailto:/, "");
  return EMAIL.test(e) ? e : null;
}

/** A website or domain that can become a domain entry: has a dot, isn't a shared mail provider. */
export function usableDomain(value: string | null | undefined): string | null {
  const d = normDomain(value);
  if (!d || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) || isFreeMailDomain(d)) return null;
  return d;
}

/** One entry as it will be saved. value is normalised; label is what the person sees. */
export interface DraftEntry {
  kind: SuppressionKind;
  value: string;
  label: string;
  note: string;
  /** Set when the file's own category column said so; otherwise the category picked for the file. */
  category: SuppressionCategory | null;
}

export function entryKey(e: { kind: string; value: string }): string {
  return `${e.kind}:${e.value}`;
}

/** One entry typed by hand, normalised; an error sentence when it can't be one. */
export function manualEntry(kind: SuppressionKind, raw: string, note = ""): { entry: DraftEntry } | { error: string } {
  const label = raw.trim();
  if (!label) return { error: "Type a company, website or email first." };
  if (kind === "email") {
    const value = normEmail(label);
    return value ? { entry: { kind, value, label, note, category: null } } : { error: `"${label}" isn't an email address.` };
  }
  if (kind === "domain") {
    const d = normDomain(label);
    if (d && isFreeMailDomain(d)) return { error: `${d} is a shared email provider, so it would block strangers. Add the person's email address instead.` };
    const value = usableDomain(label);
    return value ? { entry: { kind, value, label, note, category: null } } : { error: `"${label}" isn't a website. Try something like acme.com.` };
  }
  const value = normCompany(label);
  return value ? { entry: { kind, value, label, note, category: null } } : { error: "That company name has no letters or numbers in it." };
}

/**
 * One line someone typed with no kind picked: an address when it has an @, a website when it looks
 * like one (acme.com, https://acme.com/about), otherwise a company name. Null when it can't be any.
 */
export function guessEntry(raw: string): DraftEntry | null {
  const text = raw.trim();
  if (!text) return null;
  const bare = text.replace(/^[a-z]+:\/\//i, "");
  const kind: SuppressionKind = text.includes("@") ? "email" : /^[^\s/]+\.[a-z]{2,}(\/\S*)?$/i.test(bare) ? "domain" : "company";
  const result = manualEntry(kind, text);
  return "entry" in result ? result.entry : null;
}

/** The entries a lead writes when it's blocked: its company, its website (if not free mail) and its email. */
export function leadEntries(lead: { businessName: string; email: string; domain?: string | null; website?: string | null }): DraftEntry[] {
  const out: DraftEntry[] = [];
  const company = normCompany(lead.businessName);
  if (company) out.push({ kind: "company", value: company, label: lead.businessName.trim(), note: "", category: null });
  const domain = usableDomain(lead.domain) ?? usableDomain(lead.website) ?? usableDomain(emailDomain(lead.email));
  if (domain) out.push({ kind: "domain", value: domain, label: domain, note: "", category: null });
  const email = normEmail(lead.email);
  if (email) out.push({ kind: "email", value: email, label: email, note: "", category: null });
  return out;
}

// CSV ---------------------------------------------------------------------------------------------

type Column = "company" | "domain" | "email" | "category" | "note";

// Header spellings, compared after lower-casing and stripping everything but letters.
const HEADERS: Record<Column, string[]> = {
  company: ["company", "companyname", "business", "businessname", "organization", "organisation", "account", "accountname", "client", "clientname"],
  domain: ["domain", "website", "url", "site", "web", "companywebsite", "companydomain", "websiteurl", "companyurl"],
  email: ["email", "emailaddress", "workemail", "contactemail", "mail", "emails"],
  category: ["category", "list"],
  note: ["note", "notes", "reason", "comment", "comments"],
};

const headerKey = (h: string) => h.toLowerCase().replace(/[^a-z]/g, "");

function columnsOf(headers: string[]): Partial<Record<Column, number>> {
  const keys = headers.map(headerKey);
  const map: Partial<Record<Column, number>> = {};
  const used = new Set<number>();
  for (const col of Object.keys(HEADERS) as Column[]) {
    for (const alias of HEADERS[col]) {
      const i = keys.findIndex((k, idx) => k === alias && !used.has(idx));
      if (i !== -1) {
        map[col] = i;
        used.add(i);
        break;
      }
    }
  }
  return map;
}

/** A category column's words, if they clearly name one of the three. */
export function categoryFromText(text: string): SuppressionCategory | null {
  const t = text.toLowerCase();
  if (!t.trim()) return null;
  if (/do\s*not|don'?t|dnc|never|unsubscrib|block/.test(t)) return "do_not_contact";
  if (/existing|client|customer|partner|relationship|current/.test(t)) return "existing_relationship";
  if (/contacted|previous|past|old|before/.test(t)) return "contacted_before";
  return null;
}

export interface CsvSkip {
  /** The row's number counting the header as 1 (blank lines aren't counted). */
  row: number;
  /** The row's cells, so the person can find it. */
  text: string;
  why: string;
}

export interface CsvRead {
  entries: DraftEntry[];
  /** Rows that gave nothing to save. */
  skipped: CsvSkip[];
  /** Things left out of a row that still gave something (a gmail.com website, a bad address). */
  notes: CsvSkip[];
  rows: number;
  columns: Column[];
  /** Entries that were already in the file once (same company, website or email). */
  duplicates: number;
  /** Set when nothing can be read at all. */
  error: string | null;
}

export const MAX_CSV_ROWS = 20_000;
/** Entries per save call: the browser sends a big file in several calls, each well under the request limit. */
export const MAX_ENTRIES_PER_CALL = 1000;

/**
 * Reads a CSV with a header row. Each row can give up to three entries: the company, a domain (the
 * website column, or the email's domain when it isn't a shared provider) and the email.
 */
export function readSuppressionCsv(text: string): CsvRead {
  const [headers = [], ...body] = parseCsv(text);
  const cols = columnsOf(headers);
  const result: CsvRead = { entries: [], skipped: [], notes: [], rows: body.length, columns: Object.keys(cols) as Column[], duplicates: 0, error: null };
  if (cols.company === undefined && cols.domain === undefined && cols.email === undefined) {
    result.error = "Couldn't find a company, website or email column. The first row of the file should name the columns, for example: Company, Website, Email.";
    return result;
  }
  if (body.length > MAX_CSV_ROWS) {
    result.error = `That file has ${body.length.toLocaleString("en-US")} rows. Split it into files of ${MAX_CSV_ROWS.toLocaleString("en-US")} rows or fewer.`;
    return result;
  }
  const seen = new Set<string>();
  const cell = (r: string[], c: Column) => (cols[c] === undefined ? "" : (r[cols[c]!] ?? "").trim());

  body.forEach((r, i) => {
    const row = i + 2;
    const text = r.map((c) => c.trim()).filter(Boolean).join(", ").slice(0, 120);
    const company = cell(r, "company");
    const website = cell(r, "domain");
    const emailText = cell(r, "email");
    const note = cell(r, "note").slice(0, 1000);
    const category = categoryFromText(cell(r, "category"));
    const found: DraftEntry[] = [];
    const left: string[] = [];

    const companyValue = normCompany(company);
    if (companyValue) found.push({ kind: "company", value: companyValue, label: company.slice(0, 320), note, category });

    // A cell can hold more than one address ("a@x.com; b@x.com").
    const emails = emailText ? emailText.split(/[;,\s]+/).filter(Boolean) : [];
    const goodEmails: string[] = [];
    for (const raw of emails) {
      const e = normEmail(raw);
      if (e) goodEmails.push(e);
      else left.push(`"${raw}" isn't an email address`);
    }

    let domain: string | null = null;
    if (website) {
      domain = usableDomain(website);
      if (!domain) {
        const d = normDomain(website);
        left.push(d && isFreeMailDomain(d) ? `${d} is a shared email provider, so no website rule` : `"${website}" isn't a website`);
      }
    }
    if (!domain) {
      // No website: the company's own email domain stands in for it. gmail.com and the like never do.
      domain = goodEmails.map((e) => usableDomain(emailDomain(e))).find(Boolean) ?? null;
    }
    if (domain) found.push({ kind: "domain", value: domain, label: domain, note, category });
    for (const e of goodEmails) found.push({ kind: "email", value: e, label: e, note, category });

    if (!found.length) {
      result.skipped.push({ row, text, why: left[0] ?? "Nothing in the company, website or email columns" });
      return;
    }
    if (left.length) result.notes.push({ row, text, why: left.join("; ") });
    for (const e of found) {
      const k = entryKey(e);
      if (seen.has(k)) {
        result.duplicates += 1;
        continue;
      }
      seen.add(k);
      result.entries.push(e);
    }
  });
  return result;
}

/** How many of each kind, for the preview. */
export function countByKind(entries: { kind: SuppressionKind }[]): Record<SuppressionKind, number> {
  const out: Record<SuppressionKind, number> = { company: 0, domain: 0, email: 0 };
  for (const e of entries) out[e.kind] += 1;
  return out;
}
