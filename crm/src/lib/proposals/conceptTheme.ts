// The concept site's look, taken from the company it is for: its colours, a light or dark ground, a
// type family and a corner shape that fit its trade. Nothing here is Launch Control's own design
// language (that stays on the proposal page, theme.ts LAUNCH_CONTROL_THEME). Contrast is checked,
// not hoped for: text colours are moved toward the ink until they read at 4.5:1. Pure.
import { contrast, hexToRgb, rgbToHex } from "./theme";
import type { SiteContent } from "./schema";

export type ConceptDesign = SiteContent["design"];

const TEXT_MIN = 4.5;
const WHITE = "#ffffff";
const BLACK = "#000000";

function mix(hex: string, toward: string, t: number): string {
  const a = hexToRgb(hex);
  const b = hexToRgb(toward);
  return rgbToHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
}

/** How far toward `ink` a colour must move to reach `min` against `ground` (0 = reads as it is). */
export function shiftNeeded(hex: string, ground: string, ink: string, min = TEXT_MIN): number {
  for (let t = 0; t <= 1.0001; t += 0.05) {
    if (contrast(mix(hex, ink, t), ground) >= min) return t;
  }
  return 1;
}

/** The colour, moved toward `ink` in 5% steps until it reads at `min` on `ground`. */
export function readableOn(hex: string, ground: string, ink: string, min = TEXT_MIN): string {
  return mix(hex, ink, shiftNeeded(hex, ground, ink, min));
}

/** Black or white, whichever reads better on the colour. */
export function inkOn(hex: string, dark: string, light: string): string {
  return contrast(dark, hex) >= contrast(light, hex) ? dark : light;
}

/** Past this, a shifted colour stops looking like the brand (navy turns periwinkle). */
const MAX_SHIFT = 0.25;
/** A fill needs to stand off its ground at least this much to read as a button or a panel. */
const FILL_MIN = 1.6;

export interface ConceptTheme {
  dark: boolean;
  bg: string;
  surface: string;
  elevated: string;
  border: string;
  text: string;
  heading: string;
  muted: string;
  subtle: string;
  /** Accent for text and outlines on the ground: at least 4.5:1. */
  accent: string;
  /** The brand colour as a fill (buttons), with the ink that reads on it. */
  accentFill: string;
  onAccent: string;
  /** The inquiry panel: the brand colour as it is, with its ink. */
  panel: string;
  onPanel: string;
}

/**
 * The ground carries a trace of the brand colour so two companies never share one black or one
 * white. The lead colour is the first brand colour that reads on the ground without drifting.
 */
export function conceptTheme(colors: SiteContent["brand"]["colors"], design: ConceptDesign): ConceptTheme {
  const dark = design.ground === "dark";
  const given = [colors.primary, colors.secondary, colors.tertiary].filter((c): c is string => Boolean(c));
  const bg = dark ? mix(colors.primary, "#08090b", 0.95) : mix(colors.primary, WHITE, 0.975);
  const ink = dark ? WHITE : BLACK;
  const lead = given.find((c) => shiftNeeded(c, bg, ink) <= MAX_SHIFT) ?? colors.primary;
  const text = dark ? "#f3f4f5" : mix(colors.primary, "#111214", 0.92);
  const step = (t: number) => mix(bg, dark ? WHITE : mix(colors.primary, BLACK, 0.6), t);
  // A fill is the brand colour itself when it stands off the ground; otherwise the readable accent.
  const fillSource = given.find((c) => contrast(c, bg) >= FILL_MIN) ?? readableOn(lead, bg, ink);
  const inkDark = dark ? bg : text;
  const inkLight = dark ? text : WHITE;
  const panel = contrast(colors.primary, bg) >= FILL_MIN ? colors.primary : fillSource;
  const surface = step(dark ? 0.04 : 0.035);
  const elevated = step(dark ? 0.08 : 0.07);
  // Quiet text also sits on the surface and elevated grounds, so it is made readable on the one
  // furthest from the page ground.
  const quiet = (t: number) => readableOn(mix(text, bg, t), elevated, ink);
  return {
    dark,
    bg,
    surface,
    elevated,
    border: step(dark ? 0.16 : 0.16),
    text,
    heading: dark ? "#ffffff" : text,
    muted: quiet(0.3),
    subtle: quiet(0.5),
    accent: readableOn(lead, bg, ink),
    accentFill: fillSource,
    onAccent: inkOn(fillSource, inkDark, inkLight),
    panel,
    onPanel: inkOn(panel, inkDark, inkLight),
  };
}

interface TypeSet {
  display: string;
  body: string;
  headingWeight: string;
  headingTracking: string;
  headingLeading: string;
  /** Condensed faces read small at the same size, so their display sizes step up. */
  displayScale: string;
  buttonFont: string;
  buttonWeight: string;
  buttonSize: string;
}

const BODY = "var(--font-c-public-sans), Arial, sans-serif";
const ARCHIVO = "var(--font-c-archivo), Arial, sans-serif";

const TYPE: Record<ConceptDesign["type"], TypeSet> = {
  modern: { display: ARCHIVO, body: BODY, headingWeight: "700", headingTracking: "-0.025em", headingLeading: "1.08", displayScale: "1", buttonFont: BODY, buttonWeight: "600", buttonSize: "1rem" },
  condensed: {
    display: "var(--font-c-barlow-condensed), 'Arial Narrow', Arial, sans-serif",
    body: BODY,
    headingWeight: "700",
    headingTracking: "0",
    headingLeading: "1",
    displayScale: "1.22",
    buttonFont: "var(--font-c-barlow-condensed), 'Arial Narrow', Arial, sans-serif",
    buttonWeight: "600",
    buttonSize: "1.15rem",
  },
  slab: { display: "var(--font-c-bitter), Rockwell, Georgia, serif", body: BODY, headingWeight: "700", headingTracking: "-0.015em", headingLeading: "1.1", displayScale: "0.96", buttonFont: BODY, buttonWeight: "600", buttonSize: "1rem" },
  serif: { display: "var(--font-c-source-serif), Georgia, serif", body: BODY, headingWeight: "600", headingTracking: "-0.015em", headingLeading: "1.1", displayScale: "1", buttonFont: BODY, buttonWeight: "600", buttonSize: "1rem" },
};

const RADIUS: Record<ConceptDesign["shape"], { box: string; button: string }> = {
  square: { box: "0px", button: "0px" },
  soft: { box: "10px", button: "8px" },
  round: { box: "18px", button: "9999px" },
};

/** Every custom property the concept page sets on its root (concept.css reads them). */
export function conceptVars(theme: ConceptTheme, design: ConceptDesign): Record<string, string> {
  const type = TYPE[design.type];
  const radius = RADIUS[design.shape];
  const upper = design.headings === "upper";
  // Condensed button labels are set in capitals; every other family keeps sentence case.
  const buttonUpper = design.type === "condensed";
  return {
    "--lc-bg": theme.bg,
    "--lc-surface": theme.surface,
    "--lc-elevated": theme.elevated,
    "--lc-border": theme.border,
    "--lc-text": theme.text,
    "--lc-steel": theme.heading,
    "--lc-muted": theme.muted,
    "--lc-subtle": theme.subtle,
    "--lc-accent": theme.accent,
    "--lc-accent-fill": theme.accentFill,
    "--lc-on-accent": theme.onAccent,
    "--lc-panel": theme.panel,
    "--lc-on-panel": theme.onPanel,
    "--lc-scheme": theme.dark ? "dark" : "light",
    "--lc-font-display": type.display,
    "--lc-font-body": type.body,
    "--lc-font-label": type.body,
    "--lc-font-signage": type.display,
    "--lc-font-button": type.buttonFont,
    "--lc-heading-weight": type.headingWeight,
    "--lc-heading-tracking": upper ? "0.01em" : type.headingTracking,
    "--lc-heading-leading": type.headingLeading,
    "--lc-heading-transform": upper ? "uppercase" : "none",
    "--lc-display-scale": type.displayScale,
    // No tracked capitals for small labels on a company's site: plain, medium weight.
    "--lc-label-size": "0.9375rem",
    "--lc-label-weight": "600",
    "--lc-label-tracking": "0",
    "--lc-label-transform": "none",
    "--lc-signage-size": "1.05rem",
    "--lc-signage-weight": "700",
    "--lc-signage-tracking": upper ? "0.04em" : "-0.01em",
    "--lc-signage-transform": upper ? "uppercase" : "none",
    "--lc-btn-size": type.buttonSize,
    "--lc-btn-weight": type.buttonWeight,
    "--lc-btn-tracking": buttonUpper ? "0.05em" : "0",
    "--lc-btn-transform": buttonUpper ? "uppercase" : "none",
    "--lc-radius": radius.box,
    "--lc-radius-btn": radius.button,
  };
}

/** A photo is never shown wider than its own pixels: full-bleed needs a wide file, a frame a fair one. */
const FULL_BLEED_MIN = 1600;
const FRAME_MIN = 800;

/**
 * The photo rule: a concept whose first screen has no real photo of the company is not sent. True
 * when this site has none big enough, so the page fell back to their mark beside the headline.
 */
export function needsPhoto(site: { design: ConceptDesign; hero: { image: { width: number } | null } }): boolean {
  return heroLayout(site.design, site.hero.image) === "type";
}

/**
 * The hero the page can honestly show: the chosen layout, stepped down when the photo is too small
 * for it. "type" (their mark beside the headline) is for a company with no photo that qualifies, so
 * a build that has a good photo always shows it.
 */
export function heroLayout(design: ConceptDesign, image: { width: number } | null): "photo" | "split" | "type" {
  if (!image || image.width < FRAME_MIN) return "type";
  if (design.hero === "photo" && image.width >= FULL_BLEED_MIN) return "photo";
  return "split";
}
