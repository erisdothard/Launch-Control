// Is this email really for this person? (Max's Nov 25 list, section 9: "Is the email relevant to the
// recipient? Is the company name correct? Are the claims supported by our research?") Pure, no
// imports, no model call: plain text rules, so the answer never depends on the AI that wrote the email.
//
// Two strengths:
//   * recipientMixUp: the email names another company on the same list, or greets another person on
//     it. That is a mix-up, so the sender does not send it and says why.
//   * reviewFlags: things a person should look at before approving (a number or claim that is not in
//     our research on the lead, a greeting that doesn't match the contact, nothing specific to them).
//     Shown on the review page. They never stop a send on their own: a person decides.

export interface RecipientFacts {
  company: string;
  firstName: string;
  fullName: string;
  city?: string;
  website?: string;
}

/** Someone else on the same campaign. */
export interface OtherRecipient {
  company: string;
  firstName: string;
}

const COMPANY_NOISE = /\b(llc|l\.l\.c|inc|incorporated|ltd|limited|co|corp|corporation|company|the)\b\.?/g;

/** "Apex Racing, LLC" -> "apex racing": lowercase words, no punctuation or company suffixes. */
export function plainName(name: string): string {
  return (name ?? "")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(COMPANY_NOISE, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function plainText(text: string): string {
  return ` ${(text ?? "").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whether `text` names this company. One-word names must match as written (capital and all). */
function namesCompany(text: string, plain: string, company: string): boolean {
  const key = plainName(company);
  if (key.length < 5) return false;
  if (key.includes(" ")) return plain.includes(` ${key} `);
  const word = company.replace(COMPANY_NOISE, " ").replace(/[^A-Za-z0-9]+/g, " ").trim();
  return word.length >= 5 && new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(word)}([^A-Za-z0-9]|$)`).test(text);
}

const GREETING = /^\s*(?:[Hh]i|[Hh]ello|[Hh]ey|[Dd]ear|[Gg]ood\s+(?:[Mm]orning|[Aa]fternoon|[Ee]vening))[\s,]+([A-Z][A-Za-z'’-]+)/;
const GENERIC_GREETING = new Set(["there", "team", "all", "everyone", "folks", "friend", "friends", "sir", "madam", "mr", "mrs", "ms", "dr"]);

/** The name an email opens with ("Hi Dana," -> "Dana"), or "" when it greets nobody by name. */
export function greetedName(body: string): string {
  const first = (body ?? "").split("\n").find((l) => l.trim()) ?? "";
  const hit = GREETING.exec(first);
  if (!hit) return "";
  return GENERIC_GREETING.has(hit[1].toLowerCase()) ? "" : hit[1];
}

function isTheirName(name: string, me: RecipientFacts): boolean {
  const n = name.toLowerCase();
  const mine = `${me.firstName} ${me.fullName}`.toLowerCase().split(/[^a-z'’-]+/).filter(Boolean);
  return mine.includes(n);
}

function who(me: RecipientFacts): string {
  const person = me.firstName.trim() || me.fullName.trim();
  const company = me.company.trim();
  if (person && company) return `${person} at ${company}`;
  return person || company || "someone else";
}

/**
 * Why this email looks written for someone else on the same list, or null. `shared` is the
 * campaign's own subject and message as typed (with their {{fields}}): a company the team named in
 * those words on purpose is the same for everyone and is not a mix-up.
 */
export function recipientMixUp(subject: string, body: string, me: RecipientFacts, others: OtherRecipient[], shared = ""): string | null {
  const text = `${subject ?? ""}\n${body ?? ""}`;
  const plain = plainText(text);
  const sharedPlain = plainText(shared);
  const mine = plainName(me.company);

  const seen = new Set<string>();
  for (const other of others) {
    const key = plainName(other.company);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    // The same company (two contacts there), or one name inside the other ("Apex" / "Apex Racing").
    if (mine && (key === mine || mine.includes(key) || key.includes(mine))) continue;
    if (namesCompany(shared, sharedPlain, other.company)) continue;
    if (namesCompany(text, plain, other.company)) {
      return `it names "${other.company.trim()}", but this email is going to ${who(me)}`;
    }
  }

  const greeted = greetedName(body);
  if (greeted && !isTheirName(greeted, me) && greetedName(shared) !== greeted) {
    const someoneElse = others.some((o) => o.firstName.trim().toLowerCase() === greeted.toLowerCase());
    if (someoneElse) return `it greets "${greeted}", who is someone else on this list; this email is going to ${who(me)}`;
  }
  return null;
}

// --- flags for a person to check ----------------------------------------------------------------------

const CLAIM_PATTERNS: RegExp[] = [
  /\$\s?\d[\d,]*(?:\.\d+)?\s?(?:k|m|million|thousand)?\b/gi,
  /\b\d+(?:\.\d+)?\s?(?:%|percent\b)/gi,
  /\b\d+(?:\.\d+)?x\b/gi,
  /\b\d[\d,]*\+?\s+(?:years?|locations?|cars?|drivers?|events?|races?|customers?|clients?|employees?|staff|reviews?|members?|teams?|tracks?|karts?|students?|wins?|championships?)\b/gi,
  /\b\d(?:\.\d)?[\s-]?stars?\b/gi,
  /\b(?:since|founded in|established in|est\.?)\s+(?:19|20)\d{2}\b/gi,
];
const CLAIM_PHRASES = /\b(award[- ]winning|voted (?:the )?best|number one|#1|the largest|the oldest|the only|fastest[- ]growing|family[- ]owned|family[- ]run|veteran[- ]owned|nationally ranked|record[- ]holding)\b/gi;

function numbersIn(token: string): string[] {
  return (token.replace(/,/g, "").match(/\d+(?:\.\d+)?/g) ?? []).map((n) => n.replace(/\.0+$/, ""));
}

function hasNumber(haystack: string, n: string): boolean {
  return new RegExp(`(^|[^\\d.])${escapeRegExp(n)}(\\.0+)?([^\\d]|$)`).test(haystack);
}

/**
 * Numbers and factual claims in the email that are not in what we know about the lead. `research`
 * is everything on the lead's record as one string; `shared` is the campaign's own words as typed
 * (a number the team wrote there on purpose, like our own price, is not flagged).
 */
export function unsupportedClaims(subject: string, body: string, research: string, shared = ""): string[] {
  const text = `${subject ?? ""}\n${body ?? ""}`;
  const known = `${research ?? ""}\n${shared ?? ""}`.toLowerCase().replace(/,/g, "");
  const out: string[] = [];
  const add = (claim: string) => {
    const c = claim.replace(/\s+/g, " ").trim();
    if (c && !out.some((x) => x.toLowerCase() === c.toLowerCase())) out.push(c);
  };
  for (const pattern of CLAIM_PATTERNS) {
    for (const hit of text.matchAll(pattern)) {
      const numbers = numbersIn(hit[0]);
      if (numbers.length && numbers.some((n) => !hasNumber(known, n))) add(hit[0]);
    }
  }
  for (const hit of text.matchAll(CLAIM_PHRASES)) {
    const phrase = hit[0].toLowerCase().replace(/-/g, " ");
    if (!known.replace(/-/g, " ").includes(phrase)) add(hit[0]);
  }
  return out;
}

/** Whether anything in the email is about this person or business in particular. */
export function mentionsThem(subject: string, body: string, me: RecipientFacts): boolean {
  const text = `${subject ?? ""}\n${body ?? ""}`;
  const plain = plainText(text);
  const company = plainName(me.company);
  if (company.length >= 3 && plain.includes(` ${company} `)) return true;
  const first = me.firstName.trim().toLowerCase();
  if (first.length >= 2 && plain.includes(` ${first} `)) return true;
  const city = plainName(me.city ?? "");
  if (city.length >= 3 && plain.includes(` ${city} `)) return true;
  const site = (me.website ?? "").toLowerCase().replace(/^https?:\/\/(www\.)?/, "").split("/")[0];
  return site.length >= 4 && text.toLowerCase().includes(site);
}

export const MAX_REVIEW_FLAGS = 4;

/**
 * What a person should check before approving this email, as plain sentences; [] when nothing
 * stands out. `research` is null when the recipient is not a lead (nothing to check claims against).
 */
export function reviewFlags(subject: string, body: string, me: RecipientFacts, research: string | null, shared = ""): string[] {
  const flags: string[] = [];
  const greeted = greetedName(body);
  if (greeted && !isTheirName(greeted, me) && greetedName(shared) !== greeted) {
    const onFile = me.firstName.trim() || me.fullName.trim();
    flags.push(onFile ? `It greets "${greeted}", but the contact on file is ${onFile}.` : `It greets "${greeted}", and there is no contact name on file to check that against.`);
  }
  if (!mentionsThem(subject, body, me)) flags.push("Nothing in it is specific to them: it doesn't mention their name, company, city or website.");
  if (research !== null) {
    for (const claim of unsupportedClaims(subject, body, research, shared)) {
      flags.push(`It says "${claim}", which isn't in our research on them. Check it before approving.`);
    }
  }
  return flags.slice(0, MAX_REVIEW_FLAGS);
}
