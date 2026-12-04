// Who a "referral" reply points us to, read from the reply itself with plain text rules (no model
// call). Used when a person labels a reply "Pointed us to someone else" in the CRM; the worker's
// classifier supplies the same thing for replies it labels (tools/leadgen/leadgen/replies.py). Either
// way the database function create_referral_lead (migration 20261205000013) does the rest.
// Pure, no imports.

export interface Referral {
  email: string;
  /** Only when the reply clearly gives one ("talk to Dana Cole", "Dana Cole <dana@...>"). */
  name: string;
}

const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const NAME = "([A-Z][a-zA-Z'’-]+(?:\\s+[A-Z][a-zA-Z'’-]+){0,2})";
const INTRO = new RegExp(`(?:contact|reach(?:\\s+out\\s+to)?|talk\\s+to|speak\\s+(?:to|with)|email|ask(?:\\s+for)?|try|cc(?:'d|’d|ed)?|copied|looping\\s+in|loop\\s+in|is|to)\\s+${NAME}\\b`);

/** The part the person wrote: everything above the quoted earlier message and their signature block. */
export function ownWords(body: string): string {
  const lines = (body ?? "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line) || /^\s*On .{0,200}wrote:\s*$/.test(line) || /^\s*-{2,}\s*Original Message/i.test(line) || /^\s*From:\s.+/.test(line)) break;
    out.push(line);
  }
  return out.join("\n");
}

/**
 * The one other person a reply names by address, or null. Only when there is exactly one address in
 * their own words that is not the sender's and not ours: two candidates is a guess, and a guess is
 * left to the person reading it (the task "Get in touch with the person they named" stays).
 */
export function referralFromReply(body: string, sender: string, ours: string[] = []): Referral | null {
  const own = ownWords(body);
  const skip = new Set([sender, ...ours].map((a) => a.trim().toLowerCase()).filter(Boolean));
  const found = [...new Set((own.match(ADDRESS) ?? []).map((a) => a.toLowerCase().replace(/\.$/, "")))].filter((a) => !skip.has(a));
  if (found.length !== 1) return null;
  const email = found[0];

  // "Dana Cole <dana@x.com>" or "Dana Cole (dana@x.com)" first, then "talk to Dana Cole".
  const at = own.toLowerCase().indexOf(email);
  const before = own.slice(Math.max(0, at - 80), at);
  const beside = new RegExp(`${NAME}\\s*(?:[<(\\[]|at|:|,|-)?\\s*$`).exec(before.replace(/mailto:\s*$/i, ""));
  const sentence = INTRO.exec(before) ?? INTRO.exec(own);
  const name = (beside?.[1] ?? sentence?.[1] ?? "").trim();
  // A capitalised word that starts a sentence is not a name ("Please", "Thanks", "Email").
  const notAName = /^(please|thanks|thank|hi|hello|hey|email|contact|reach|try|ask|best|regards|sorry|you|she|he|they|her|him|our|my|the|we|i)$/i;
  const clean = name.split(/\s+/).filter((w) => !notAName.test(w)).join(" ");
  return { email, name: clean };
}
