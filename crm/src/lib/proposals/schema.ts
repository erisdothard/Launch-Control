// The content of a Build proposal row (migration 20261208000007), validated before anything renders.
// The worker (tools/leadgen/leadgen/proposal/content.py) writes these shapes with the same limits;
// fixtures/site.json and fixtures/proposal.json are checked by both test suites so the two can't drift.
//
// Never fabricate: every item that carries client facts has `confirm`. True means the fact was not
// found in a source (or the source asked for the client's sign-off); the page marks it "To confirm".
// Pure: no env, no IO.
import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => z.string().trim().max(max).default("");
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a #rrggbb colour");
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, "a lowercase slug");
const httpUrl = z
  .string()
  .trim()
  .max(1000)
  .refine((v) => /^https?:\/\//i.test(v) && URL.canParse(v), "an http(s) link");

export const imageSchema = z.object({
  src: httpUrl,
  width: z.number().int().min(16).max(8000),
  height: z.number().int().min(16).max(20000),
  alt: z.string().trim().max(200).default(""),
});
export type ProposalImage = z.infer<typeof imageSchema>;

const cta = z.object({
  label: text(40),
  /** The inquiry path the button opens on; null opens the form on its first path. */
  path: slug.nullable().default(null),
});

const item = z.object({
  title: text(80),
  body: optionalText(500),
  points: z.array(text(200)).max(8).default([]),
  /** A short fact line such as a price the client gave, shown in mono. */
  meta: optionalText(80),
  confirm: z.boolean().default(false),
  cta: cta.nullable().default(null),
  /** The photo or drawing that shows this offer (their car for a drive offer). */
  image: imageSchema.nullable().default(null),
});

const offers = z.object({
  kind: z.literal("offers"),
  id: slug,
  title: text(80),
  intro: optionalText(500),
  items: z.array(item).min(1).max(6),
});

const story = z.object({
  kind: z.literal("story"),
  id: slug,
  title: text(80),
  body: text(1400),
  highlights: z.array(z.object({ text: text(200), confirm: z.boolean().default(false) })).max(10).default([]),
  image: imageSchema.nullable().default(null),
});

const scheduleEvent = z.object({
  date: text(40),
  venue: text(100),
  place: optionalText(80),
  note: optionalText(120),
  confirm: z.boolean().default(false),
});

const schedule = z.object({
  kind: z.literal("schedule"),
  id: slug,
  title: text(80),
  intro: optionalText(500),
  groups: z
    .array(z.object({ label: text(60), note: optionalText(300), events: z.array(scheduleEvent).min(1).max(24) }))
    .min(1)
    .max(4),
  footnote: optionalText(500),
});

const media = z.object({
  kind: z.literal("media"),
  id: slug,
  title: text(80),
  intro: optionalText(500),
  images: z.array(imageSchema).max(6).default([]),
  links: z.array(z.object({ label: text(80), href: httpUrl, kind: z.enum(["video", "social", "article"]).default("article") })).max(8).default([]),
});

export const sectionSchema = z.discriminatedUnion("kind", [offers, story, schedule, media]);
export type ProposalSection = z.infer<typeof sectionSchema>;

const field = z.object({
  id: slug,
  label: text(60),
  kind: z.enum(["text", "email", "tel", "select", "textarea"]),
  options: z.array(text(60)).max(10).default([]),
  required: z.boolean().default(false),
});
export type InquiryField = z.infer<typeof field>;

export const siteContentSchema = z.object({
  version: z.literal(1),
  brand: z.object({
    name: text(80),
    logo: imageSchema.nullable().default(null),
    colors: z.object({ primary: hex, secondary: hex.nullable().default(null), tertiary: hex.nullable().default(null) }),
    location: optionalText(120),
  }),
  /** The design direction set for this company (step 2 of the method), shown to the team only. */
  direction: z.object({ summary: text(600) }),
  /**
   * How this company's site looks: its own, never ours. Set by the direction step from the company's
   * current site (or its materials when it has none). Rows built before this existed take the defaults.
   */
  design: z
    .object({
      // A row from before the look was chosen per company had its colours picked for a dark ground.
      ground: z.enum(["dark", "light"]).default("dark"),
      type: z.enum(["modern", "condensed", "slab", "serif"]).default("modern"),
      shape: z.enum(["square", "soft", "round"]).default("soft"),
      hero: z.enum(["photo", "split", "type"]).default("photo"),
      headings: z.enum(["normal", "upper"]).default("normal"),
    })
    .default({ ground: "dark", type: "modern", shape: "soft", hero: "photo", headings: "normal" }),
  hero: z.object({
    eyebrow: z.array(text(40)).max(3).default([]),
    title: text(90),
    body: text(360),
    image: imageSchema.nullable().default(null),
    primaryCta: cta,
    secondaryCta: z.object({ label: text(40), section: slug }).nullable().default(null),
  }),
  sections: z.array(sectionSchema).min(1).max(6),
  inquiry: z.object({
    title: text(80),
    body: optionalText(400),
    paths: z
      .array(z.object({ id: slug, label: text(40), intro: optionalText(240), fields: z.array(field).max(7).default([]) }))
      .min(1)
      .max(4),
    /** The instant reply every inquiry gets. {name} and {path} are filled in on the page. */
    reply: z.object({ subject: text(120), body: text(1200) }),
    booking: z.object({ title: text(80), body: optionalText(300), visitTypes: z.array(text(40)).min(1).max(4) }),
  }),
  contact: z.object({
    email: optionalText(120),
    phone: optionalText(40),
    links: z.array(z.object({ label: text(40), href: httpUrl })).max(6).default([]),
  }),
  /** Plain notes on what still needs the client's sign-off, for the team. */
  toConfirm: z.array(text(240)).max(20).default([]),
});
export type SiteContent = z.infer<typeof siteContentSchema>;

export const PROPOSAL_SECTION_IDS = ["today", "site", "crm", "next"] as const;
export type ProposalSectionId = (typeof PROPOSAL_SECTION_IDS)[number];

export const proposalSectionSchema = z.object({
  id: z.enum(PROPOSAL_SECTION_IDS),
  title: text(80),
  body: text(900),
  points: z.array(text(220)).max(8).default([]),
});

export const proposalContentSchema = z.object({
  version: z.literal(1),
  headline: text(120),
  intro: text(700),
  sections: z
    .array(proposalSectionSchema)
    .length(PROPOSAL_SECTION_IDS.length)
    .refine((s) => PROPOSAL_SECTION_IDS.every((id, i) => s[i]?.id === id), "sections run today, site, crm, next"),
});
export type ProposalContent = z.infer<typeof proposalContentSchema>;

/** The screenshots the proposal page shows: their site today (if any) and the concept, from the worker. */
const shot = imageSchema.nullable().catch(null).default(null);
export const capturedViewSchema = z
  .object({
    current: z.object({ url: z.string().max(1000).catch(""), desktop: shot, mobile: shot }).nullable().catch(null).default(null),
    concept: z.object({ desktop: shot, mobile: shot }).nullable().catch(null).default(null),
  })
  .catch({ current: null, concept: null });
export type CapturedView = z.infer<typeof capturedViewSchema>;

/**
 * What each step of the site playbook did on a build, written by the worker (run.py playbook_record)
 * and shown on the lead page. Rows built before the playbook steps existed have none: null.
 */
const qaView = z.object({
  overflow: z.number().catch(0),
  broken: z.array(z.string()).catch([]),
  soft: z.array(z.string()).catch([]),
  gap: z.number().catch(0),
  errors: z.array(z.string()).catch([]),
  /** The checks this view failed, by name (review.py failed_checks). */
  failed: z.array(z.string()).catch([]),
});
export const playbookSchema = z
  .object({
    inventory: z.object({ pages: z.number().catch(0), photos: z.number().catch(0), colours: z.number().catch(0), has_site: z.boolean().catch(false) }),
    look: z.object({ ground: z.string().catch(""), type: z.string().catch(""), shape: z.string().catch(""), hero: z.string().catch(""), headings: z.string().catch("") }),
    images: z.object({ sharpened: z.number().catch(0), tool: z.boolean().catch(false) }),
    qa: z.object({ passed: z.boolean().catch(false), error: z.string().catch(""), views: z.record(z.string(), qaView).catch({}) }).nullable().catch(null),
  })
  .nullable()
  .catch(null);
export type Playbook = z.infer<typeof playbookSchema>;
export const parsePlaybook = (captured: unknown): Playbook =>
  playbookSchema.parse(captured && typeof captured === "object" ? ((captured as Record<string, unknown>).playbook ?? null) : null);

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

function parseWith<T>(schema: z.ZodType<T>, raw: unknown): Parsed<T> {
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  const first = r.error.issues[0];
  return { ok: false, error: first ? `${first.path.join(".") || "content"}: ${first.message}` : "invalid content" };
}

export const parseSiteContent = (raw: unknown) => parseWith(siteContentSchema, raw);
export const parseProposalContent = (raw: unknown) => parseWith(proposalContentSchema, raw);
export const parseCapturedView = (raw: unknown): CapturedView => capturedViewSchema.parse(raw ?? {});

/** Fills {name} and {path} in the instant reply; unknown braces stay as written. */
export function fillReply(template: string, values: { name: string; path: string }): string {
  return template.replace(/\{(name|path)\}/g, (_, key: "name" | "path") => values[key] || "");
}

/** The concept's nav: the sections in order (≤3), then the inquiry. */
/** Longest section title used as-is in the nav; longer ones fall back to a short label by kind. */
const NAV_MAX = 14;

export function navItems(
  content: SiteContent,
  short: Partial<Record<ProposalSection["kind"], string>> = {},
): { id: string; label: string }[] {
  return content.sections.slice(0, 3).map((s) => ({
    id: s.id,
    label: s.title.length <= NAV_MAX ? s.title : (short[s.kind] ?? s.title.split(" ").slice(0, 2).join(" ")),
  }));
}
