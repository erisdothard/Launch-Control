// Text an AI (or a template) left in an email that must never reach a customer: a merge tag that was
// never filled in, a "[First name]" blank, "Here's the draft:", the prompt's own tags. Pure, no
// imports: sendEmail runs it on every send and the campaign sender runs it on each rendered email.
// The rules are kept tight on purpose; a normal email that happens to use brackets or the word
// "draft" must still go out. sendEmail runs this on a person's own Inbox replies too, so every rule
// is written to pass an ordinary sales sentence: "as an AI consultancy", "Here's the revised
// pricing:", "we measure output only at month end".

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
/**
 * "[insert ...]", "[add ...]", "[placeholder]" and the like, whatever follows. "[Add to calendar]"
 * is a link's own wording, not a blank.
 */
const BLANK_VERB = /\[\s*(?!add\s+to\s+(?:(?:my|your|the|our)\s+)?(?:calendar|cart|contacts)\b)(?:insert|add|enter|fill in|replace|put|include|placeholder|tbd|xx+)\b[^\]\n]{0,80}\]/i;
const MERGE_TAG = /\{\{[^{}\n]{0,80}\}\}/;
const PROMPT_TAG = /<\/?\s*(untrusted_data|notes|instructions?|system|email|draft)\s*>/i;

function quote(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return `"${t.length > 40 ? `${t.slice(0, 40)}...` : t}"`;
}

// The model speaking as itself. Each pattern needs the model to be the one talking ("As an AI, I
// can't...", "I'm an AI", "as an AI language model"). "As an AI consultancy", "it works as an AI
// assistant for your front desk" and "I'm an AI consultant" are ordinary sentences and must go out.
const AI = "(?:AI|artificial intelligence)";
const AI_KIND = "(?:\\s+(?:language\\s+model|assistant|model|chatbot|system))?";
/** The phrase ends here: punctuation, a line break or the end of the text. */
const ENDS = "(?=\\s*(?:[.,;:!?)]|\\n|$))";
const SELF_TALK: RegExp[] = [
  new RegExp(`\\bas an?\\s+${AI}\\s+(?:language|text)\\s+model\\b`, "i"),
  /\bas a\s+(?:large\s+)?language model\b/i,
  // "As an AI, I can't know your revenue" / "As an AI assistant I don't have access".
  new RegExp(`\\bas an?\\s+${AI}${AI_KIND},?\\s+I\\b`, "i"),
  // "I can't browse the web as an AI." (but not "I can't promise that as an AI vendor").
  new RegExp(`\\bI\\s+(?:can(?:'|’)?t|cannot|can not|am unable to|am not able to|do not have|don(?:'|’)t have)\\b[^.!?\\n]{0,80}\\bas an?\\s+${AI}${AI_KIND}${ENDS}`, "i"),
  // "I'm an AI." / "I am just an AI language model" / "I'm an AI and can't" (but not "I'm an AI consultant").
  new RegExp(`\\bI(?:(?:'|’)m|\\s+am)\\s+(?:just\\s+|only\\s+)?an?\\s+${AI}(?:${ENDS}|\\s+(?:language\\s+model|assistant|model|chatbot)\\b|\\s+(?:and|so|but|developed|created|trained|built|made)\\b)`, "i"),
  /\bI(?:(?:'|’)m|\s+am)\s+an?\s+(?:large\s+)?language model\b/i,
  /\bI\s+(?:was|am)\s+(?:trained|developed|created)\s+by\b/i,
];

function selfTalk(text: string): string | null {
  for (const pattern of SELF_TALK) {
    const hit = pattern.exec(text);
    if (hit) return hit[0];
  }
  return null;
}

// "Here's the draft:" and its relatives: the model introducing what it wrote. The line has to be
// about an email or a draft ("Here's the revised pricing:" is a person's sentence), and has to read
// as an introduction: nothing after it, a colon at the end, or a greeting on the next line.
const INTRO = /^\s*here(?:\s+is|'s|’s)\s+(?:the|a|an|your|my)\s+(?:[\w-]+\s+){0,3}?(?:draft|e-?mail|rewrite|rewritten|revision|follow-up|revised\s+(?:draft|e-?mail|version|message|follow-up|copy|text))\b(?!\s+address)(.*)$/i;
const GREETING = /^\s*(?:(?:hi|hello|hey|dear|greetings|good\s+(?:morning|afternoon|evening))\b|subject\s*:)/i;
const FIRST_PERSON = /\b(?:I|we|my|our)\b/i;

/**
 * Whether a line is the model introducing the email that follows. `first`: the line opens the
 * message (or is the subject), where a bare "Here's the draft" can only be the model's. `next`: the
 * next line with anything on it.
 */
function isIntro(line: string, next: string | undefined, first: boolean): boolean {
  const hit = INTRO.exec(line);
  if (!hit) return false;
  const rest = hit[1] ?? "";
  // "Here is a rewritten version of the email." and then "Hi Dana," on the next line.
  if (next !== undefined && GREETING.test(next)) return true;
  if (!first) return false;
  if (/^\s*[.!:]?\s*$/.test(rest)) return true;
  // "Here's your follow-up email for Dana:" but not "Here's the email I mentioned:".
  return /:\s*$/.test(rest) && rest.length <= 80 && !FIRST_PERSON.test(rest);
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
    test: (subject, body) => {
      const hit = selfTalk(`${subject}\n${body}`);
      return hit ? `it reads as the AI talking about itself (${quote(hit)})` : null;
    },
  },
  {
    // "Here's the draft:" / "Here is a rewrite of the email" at the top, or anywhere as the line
    // right before a greeting. "Here's the email I mentioned", "Here's the revised pricing:" and
    // "Here's a draft of the agreement for your review." are left alone.
    test: (subject, body) => {
      if (isIntro(subject, undefined, true)) return `it starts with ${quote(subject)}`;
      const lines = body.replace(/^\s+/, "").split("\n");
      for (const [i, line] of lines.entries()) {
        if (!line.trim()) continue;
        const next = lines.slice(i + 1).find((l) => l.trim());
        if (isIntro(line, next, i === 0)) return i === 0 ? `it starts with ${quote(line)}` : `it has the line ${quote(line)}`;
      }
      return null;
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
    // The instruction, not the two words: "we measure output only at month end" is a sentence.
    test: (subject, body) => (/\boutput only (?:the|a|an|your|valid|plain|raw|json|text)\b/i.test(`${subject}\n${body}`) ? `it has the instruction "output only"` : null),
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
