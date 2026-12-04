// The setup checklist (Max's Nov 25 list, section 10: "walk people through these settings so they
// have a properly configured workspace before launching their first campaign"). Pure: the copy and
// the rule for each step live here; lib/store/onboarding.ts gathers the facts from live data.
// One business, one workspace: nothing here knows about tenants.

export const STEP_KEYS = ["company", "mailbox", "training", "suppression", "sending"] as const;
export type StepKey = (typeof STEP_KEYS)[number];

/** Steps a person may set aside. The rest are needed before a campaign can go out properly. */
export const SKIPPABLE_STEPS: readonly StepKey[] = ["suppression"];
/** Steps nothing in the data can prove: the person says they have looked. */
export const REVIEW_STEPS: readonly StepKey[] = ["sending"];

/** The Training sections the checklist asks for, with the words it uses for each. */
export const REQUIRED_TRAINING = [
  { section: "business", label: "what you sell" },
  { section: "icp", label: "who you sell to" },
  { section: "voice", label: "how your emails should sound" },
  { section: "good_example", label: "an example email" },
] as const;

/** The name a brand-new CRM starts with (lib/store/company.ts); it doesn't count as a company name. */
export const PLACEHOLDER_COMPANY_NAME = "Syntra CRM";

export interface OnboardingFlags {
  skipped: StepKey[];
  reviewed: StepKey[];
}

export interface OnboardingFacts {
  company: { name: string; email: string };
  /** Sending addresses that are connected and working, and ones that have stopped. */
  mailboxes: { working: number; stopped: number };
  /** How many Training entries each section holds, by section key. */
  training: Record<string, number>;
  /** Entries on the do-not-contact list. */
  suppressionEntries: number;
  flags: OnboardingFlags;
}

export type StepState = "done" | "skipped" | "todo";

export interface Step {
  key: StepKey;
  title: string;
  /** Why this matters, in a sentence. */
  why: string;
  state: StepState;
  /** Where it stands right now. */
  detail: string;
  action: { label: string; href: string };
  canSkip: boolean;
  /** Finished by the person saying so, not by the data. */
  needsReview: boolean;
}

export function isStepKey(k: unknown): k is StepKey {
  return typeof k === "string" && (STEP_KEYS as readonly string[]).includes(k);
}

export function companyDone(company: OnboardingFacts["company"]): boolean {
  const name = company.name.trim();
  return name.length > 0 && name !== PLACEHOLDER_COMPANY_NAME && company.email.trim().length > 0;
}

export function mailboxDone(mailboxes: OnboardingFacts["mailboxes"]): boolean {
  return mailboxes.working > 0;
}

/** The required Training sections that are still empty, as their plain-English labels. */
export function missingTraining(training: Record<string, number>): string[] {
  return REQUIRED_TRAINING.filter((r) => !(training[r.section] > 0)).map((r) => r.label);
}

function sentenceList(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

function companyStep(f: OnboardingFacts): Step {
  const done = companyDone(f.company);
  const name = f.company.name.trim();
  const named = name.length > 0 && name !== PLACEHOLDER_COMPANY_NAME;
  return {
    key: "company",
    title: "Add your company details",
    why: "Your name and contact email go on what the CRM sends and shows.",
    state: done ? "done" : "todo",
    detail: done ? `${name}, ${f.company.email.trim()}` : named ? "The name is in. A contact email is still missing." : "No company name yet.",
    action: { label: done ? "Edit company details" : "Add company details", href: "/admin/settings?tab=company" },
    canSkip: false,
    needsReview: false,
  };
}

function mailboxStep(f: OnboardingFacts): Step {
  const done = mailboxDone(f.mailboxes);
  const stopped = f.mailboxes.stopped > 0 ? ` ${plural(f.mailboxes.stopped, "address has", "addresses have")} stopped and needs reconnecting.` : "";
  return {
    key: "mailbox",
    title: "Connect a mailbox",
    why: "Emails go out from your own address, and replies land in the Inbox here.",
    state: done ? "done" : "todo",
    detail: done ? `${plural(f.mailboxes.working, "address", "addresses")} connected.${stopped}` : `No working address yet.${stopped}`,
    action: { label: done ? "Manage email accounts" : "Connect a mailbox", href: "/admin/settings?tab=signatures" },
    canSkip: false,
    needsReview: false,
  };
}

function trainingStep(f: OnboardingFacts): Step {
  const missing = missingTraining(f.training);
  return {
    key: "training",
    title: "Teach the AI your business",
    why: "The AI writes every email from what you tell it here, so it describes you the way you would.",
    state: missing.length === 0 ? "done" : "todo",
    detail: missing.length === 0 ? "The four sections it needs are filled in." : `Still to add: ${sentenceList(missing)}.`,
    action: { label: missing.length === 0 ? "Open Training" : "Fill in Training", href: "/admin/training" },
    canSkip: false,
    needsReview: false,
  };
}

function suppressionStep(f: OnboardingFacts): Step {
  const has = f.suppressionEntries > 0;
  const skipped = !has && f.flags.skipped.includes("suppression");
  return {
    key: "suppression",
    title: "Upload who not to contact",
    why: "Existing customers, people you've already spoken to and anyone who asked not to hear from you are never emailed.",
    state: has ? "done" : skipped ? "skipped" : "todo",
    detail: has
      ? `${plural(f.suppressionEntries, "entry", "entries")} on the list.`
      : skipped
        ? "Skipped. You can add people at any point."
        : "Nothing on the list yet. Skip this if there is nobody to leave out.",
    action: { label: has ? "Open the list" : "Add or upload a list", href: "/admin/suppression" },
    canSkip: !has,
    needsReview: false,
  };
}

function sendingStep(f: OnboardingFacts): Step {
  const reviewed = f.flags.reviewed.includes("sending");
  return {
    key: "sending",
    title: "Check sending and follow-up settings",
    why: "These decide whether replies are drafted for you, whether follow-ups go out on their own, and how many emails go out in a day.",
    state: reviewed ? "done" : "todo",
    detail: reviewed ? "You've checked these." : "Read through them once, then mark this as checked.",
    action: { label: "Open sending settings", href: "/admin/settings?tab=autopilot" },
    canSkip: false,
    needsReview: true,
  };
}

/** Every step, in the order to do them, with where each stands. */
export function buildSteps(facts: OnboardingFacts): Step[] {
  return [companyStep(facts), mailboxStep(facts), trainingStep(facts), suppressionStep(facts), sendingStep(facts)];
}

export interface Progress {
  /** Steps finished or set aside. */
  settled: number;
  total: number;
  complete: boolean;
  /** The first step still to do, or null when there is none. */
  next: Step | null;
}

export function progressOf(steps: readonly Step[]): Progress {
  const settled = steps.filter((s) => s.state !== "todo").length;
  return { settled, total: steps.length, complete: settled === steps.length, next: steps.find((s) => s.state === "todo") ?? null };
}

const NUMBER_WORDS = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/** "Three of five steps done." Ledes spell numbers out (CONVENTIONS-v2). */
export function progressSentence(p: Progress): string {
  if (p.complete) return "Setup is finished.";
  const word = (n: number) => NUMBER_WORDS[n] ?? String(n);
  if (p.settled === 0) return `${word(p.total)} steps to set up before your first campaign.`;
  return `${word(p.settled)} of ${word(p.total).toLowerCase()} steps done.`;
}

/** Adds or removes one flag, returning new lists. Steps that can't take that flag are left alone. */
export function withFlag(flags: OnboardingFlags, kind: keyof OnboardingFlags, step: StepKey, on: boolean): OnboardingFlags {
  const next: OnboardingFlags = { skipped: [...flags.skipped], reviewed: [...flags.reviewed] };
  const allowed = kind === "skipped" ? SKIPPABLE_STEPS : REVIEW_STEPS;
  if (!allowed.includes(step)) return next;
  const without = next[kind].filter((k) => k !== step);
  return { ...next, [kind]: on ? [...without, step] : without };
}
