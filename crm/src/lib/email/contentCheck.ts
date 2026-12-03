// Text an AI (or a template) left in an email that must never reach a customer: a merge tag that was
// never filled in, a "[First name]" blank, "Here's the draft:", the prompt's own tags. Pure, no
// imports: sendEmail runs it on every send and the campaign sender runs it on each rendered email.
// The rules are kept tight on purpose; a normal email that happens to use brackets or the word
// "draft" must still go out.

interface Rule {
  test: (subject: string, body: string) => string | null;
}

/** Words that, in square brackets, are a blank someone forgot to fill in. */
const BLANK_WORDS =
  "(?:(?:your|their|the|recipient'?s?|contact'?s?|prospect'?s?|client'?s?|customer'?s?|lead'?s?|company'?s?|business'?s?)\\s+)?" +
  "(?:first\\s*name|last\\s*name|full\\s*name|name|company(?:\\s*name)?|business(?:\\s*name)?|organi[sz]ation|city|town|state|industry|" +
  "website|url|link|title|job\\s*title|role|phone(?:\\s*number)?|email(?:\\s*address)?|date|day|time|address|location|niche|service|product|" +
  "recipient|contact|prospect|sender|signature|calendar\\s*link|booking\\s*link)";
const BLANK = new RegExp(`\\[\\s*${BLANK_WORDS}\\s*\\]`, "i");
/** "[insert ...]", "[add ...]", "[your ...]", "[placeholder]" and the like, whatever follows. */
const BLANK_VERB = /\[\s*(?:insert|add|enter|fill in|replace|put|include|placeholder|tbd|xx+)\b[^\]\n]{0,80}\]/i;
const MERGE_TAG = /\{\{[^{}\n]{0,80}\}\}/;
const PROMPT_TAG = /<\/?\s*(untrusted_data|notes|instructions?|system|email|draft)\s*>/i;

function firstLine(text: string): string {
  return text.replace(/^\s+/, "").split("\n", 1)[0] ?? "";
}

function quote(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return `"${t.length > 40 ? `${t.slice(0, 40)}...` : t}"`;
}

const RULES: Rule[] = [
  {
    test: (subject, body) => {
      const hit = MERGE_TAG.exec(subject) ?? MERGE_TAG.exec(body);
      return hit ? `${quote(hit[0])} was never filled in` : null;
    },
  },
  {
    test: (subject, body) => {
      const hit = BLANK.exec(subject) ?? BLANK.exec(body) ?? BLANK_VERB.exec(subject) ?? BLANK_VERB.exec(body);
      return hit ? `it still has the blank ${quote(hit[0])}` : null;
    },
  },
  {
    test: (subject, body) => (/\bas an AI\b/i.test(`${subject}\n${body}`) ? `it says "as an AI"` : null),
  },
  {
    // "Here's the draft:" / "Here is a rewrite of the email" at the top, or as a line introducing
    // what follows. "Here's the email I mentioned" in the middle of a sentence is left alone.
    test: (subject, body) => {
      const intro = /^\s*here(?:\s+is|'s|’s)\s+(?:the|a|an|your|my)\s+(?:[\w-]+\s+){0,3}?(?:draft|email|rewrite|rewritten|revised|revision|follow-up)\b(?!\s+address)/i;
      if (intro.test(firstLine(body)) || intro.test(subject)) return `it starts with ${quote(firstLine(intro.test(subject) ? subject : body))}`;
      const line = body.split("\n").find((l) => intro.test(l) && /:\s*$/.test(l));
      return line ? `it has the line ${quote(line)}` : null;
    },
  },
  {
    test: (_subject, body) => (/^\s*subject\s*:/i.test(body) ? `the message starts with "Subject:"` : null),
  },
  {
    test: (subject, body) => {
      const hit = PROMPT_TAG.exec(subject) ?? PROMPT_TAG.exec(body);
      return hit ? `it has the tag ${quote(hit[0])} from the instructions` : null;
    },
  },
  {
    test: (subject, body) => (/\boutput only\b/i.test(`${subject}\n${body}`) ? `it has the instruction "output only"` : null),
  },
  {
    // Capitals only: "todo" and "placeholder" are ordinary words in a sentence.
    test: (subject, body) => {
      const hit = /\b(TODO|PLACEHOLDER|FIXME)\b/.exec(`${subject}\n${body}`);
      return hit ? `it has "${hit[1]}" in it` : null;
    },
  },
  {
    test: (subject, body) => (/\blorem ipsum\b/i.test(`${subject}\n${body}`) ? `it has "lorem ipsum" filler text` : null),
  },
];

/**
 * Why this email looks like it still has instructions or blanks in it, in a short plain sentence
 * ("it still has the blank "[First name]""); null when it reads clean. Pass only what the sender
 * wrote, not quoted text from an earlier message.
 */
export function leakedInstruction(subject: string, body: string): string | null {
  const s = (subject ?? "").replace(/\r\n/g, "\n");
  const b = (body ?? "").replace(/\r\n/g, "\n");
  for (const rule of RULES) {
    const why = rule.test(s, b);
    if (why) return why;
  }
  return null;
}
