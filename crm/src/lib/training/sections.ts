// The Training page's sections (migration 20261204000002_training.sql, Max's Explee list section 7).
// Pure: safe on the server and in client components. The worker reads the same rows before it writes
// (tools/leadgen/leadgen/training.py), so the keys here are the database's `section` values.

export const TRAINING_SECTIONS = [
  "business",
  "voice",
  "rule",
  "good_example",
  "bad_example",
  "objection",
  "pricing",
  "icp",
  "avoid",
  "qualification",
] as const;
export type TrainingSection = (typeof TRAINING_SECTIONS)[number];

export const EXAMPLE_KINDS = ["first_email", "reply", "follow_up"] as const;
export type ExampleKind = (typeof EXAMPLE_KINDS)[number];

export const KIND_LABELS: Record<ExampleKind, string> = {
  first_email: "First email",
  reply: "Reply to a prospect",
  follow_up: "Follow-up",
};

export interface SectionInfo {
  title: string;
  /** One or two sentences: what goes here and who reads it. */
  why: string;
  /** Label for the main text box. */
  bodyLabel: string;
  placeholder: string;
  /** Shows a short title field (and what it's called). */
  titleLabel?: string;
  /** Examples: which kind of email, and an industry to match leads on. */
  example?: boolean;
  /** One short line per entry (words to avoid). */
  short?: boolean;
}

export const SECTION_INFO: Record<TrainingSection, SectionInfo> = {
  business: {
    title: "Business and product information",
    why: "What we do and what we sell. Every email the AI writes describes us from this.",
    bodyLabel: "Description",
    placeholder: "Launch Control helps motorsport businesses bring in customers...",
    titleLabel: "Heading",
  },
  voice: {
    title: "Brand voice and writing preferences",
    why: "How our emails should sound. The longer writing style in Settings › Automation also applies.",
    bodyLabel: "Preference",
    placeholder: "Write like one racer to another, never like a marketing department.",
  },
  rule: {
    title: "Corrections to remember",
    why: "Standing instructions the AI follows on every email from now on. Ticking “Remember this for future emails” on a rewrite note adds it here.",
    bodyLabel: "Correction",
    placeholder: "Don't mention Hyper Racer to karting tracks.",
  },
  good_example: {
    title: "Examples of good outreach",
    why: "Emails to learn from. The AI reads the few that fit each email best, by kind and industry.",
    bodyLabel: "The email",
    placeholder: "Subject: ...\n\nHi Ryan,\n...",
    titleLabel: "Name",
    example: true,
  },
  bad_example: {
    title: "Examples of bad outreach",
    why: "Emails the AI should not write like. Say why in the note.",
    bodyLabel: "The email",
    placeholder: "Hi there, I hope this finds you well...",
    titleLabel: "Name",
    example: true,
  },
  objection: {
    title: "Answers to common objections",
    why: "How we answer when a prospect pushes back. Used when the AI drafts a reply.",
    bodyLabel: "Our answer",
    placeholder: "Completely understand. I'm not suggesting you replace anything that's working...",
    titleLabel: "The objection",
  },
  pricing: {
    title: "Pricing and commercial information",
    why: "Used only in replies, and only when a prospect asks about cost. First emails never mention price.",
    bodyLabel: "Pricing",
    placeholder: "Hands-on business development starts at $3,000 a month for an initial 90-day period.",
    titleLabel: "Offer",
  },
  icp: {
    title: "Ideal customer profiles",
    why: "Who we are best for. The AI uses it to judge which of our services fits a lead.",
    bodyLabel: "Description",
    placeholder: "Arrive-and-drive programs, racing schools, endurance teams...",
    titleLabel: "Name",
  },
  avoid: {
    title: "Words and phrases to avoid",
    why: "The AI is told never to use these, and any draft that does is written again.",
    bodyLabel: "Word or phrase",
    placeholder: "just checking in",
    short: true,
  },
  qualification: {
    title: "Lead qualification criteria",
    why: "What makes a lead worth contacting, and what doesn't. Kept for lead generation.",
    bodyLabel: "Criteria",
    placeholder: "Parts sellers and street tuning shops are not a fit.",
    titleLabel: "Name",
  },
};

export const MAX_BODY = 8000;
export const MAX_TITLE = 300;
export const MAX_NOTE = 1000;
export const MAX_INDUSTRY = 200;

export function isTrainingSection(v: unknown): v is TrainingSection {
  return typeof v === "string" && (TRAINING_SECTIONS as readonly string[]).includes(v);
}

export function isExampleKind(v: unknown): v is ExampleKind {
  return typeof v === "string" && (EXAMPLE_KINDS as readonly string[]).includes(v);
}

export interface TrainingDraft {
  section: TrainingSection;
  title: string;
  body: string;
  note: string;
  kind: ExampleKind | null;
  industry: string;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim().slice(0, max) : "");

/** What the browser sent, as a row the database accepts, or a sentence saying what's missing. */
export function cleanTrainingInput(input: {
  section: unknown;
  title?: unknown;
  body: unknown;
  note?: unknown;
  kind?: unknown;
  industry?: unknown;
}): { draft: TrainingDraft } | { error: string } {
  if (!isTrainingSection(input.section)) return { error: "Pick a section." };
  const info = SECTION_INFO[input.section];
  const body = text(input.body, MAX_BODY + 1);
  if (!body) return { error: `Write the ${info.bodyLabel.toLowerCase()} first.` };
  if (body.length > MAX_BODY) return { error: "Keep it under 8,000 characters." };
  if (info.short && body.length > 200) return { error: "Keep each word or phrase short; add another entry for the next one." };
  return {
    draft: {
      section: input.section,
      title: info.titleLabel ? text(input.title, MAX_TITLE) : "",
      body,
      note: text(input.note, MAX_NOTE),
      kind: info.example && isExampleKind(input.kind) ? input.kind : input.section === "objection" ? "reply" : null,
      industry: info.example ? text(input.industry, MAX_INDUSTRY) : "",
    },
  };
}
