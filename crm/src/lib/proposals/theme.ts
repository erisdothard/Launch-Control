// A client's brand colours, fitted into Launch Control's design language (.ulpi/design/DESIGN.md).
// The ground, the neutrals, type, radius and motion stay ours; the client's colours take the places
// yellow / orange / red hold on our own site: the accent (eyebrows, primary button, nav CTA), the
// livery stripe (5:3:2) and the full-bleed inquiry panel. Contrast is checked here, not hoped for:
// the text accent is lifted until it reads at 4.5:1 on the ground, and the panel ink is whichever of
// our black or white reads better on the client's colour. Pure.

export const GROUND = "#050607";
export const INK_LIGHT = "#f4f6f8";
const TEXT_MIN = 4.5;
const MARK_MIN = 3;

type Rgb = [number, number, number];

export function hexToRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) throw new Error(`Not a #rrggbb colour: ${hex}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]: Rgb): string {
  return `#${[r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;
}

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.2 contrast ratio between two colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function mix(hex: string, toward: string, t: number): string {
  const a = hexToRgb(hex);
  const b = hexToRgb(toward);
  return rgbToHex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
}

/** The colour, mixed toward white in 5% steps until it reaches `min` against the ground. */
export function liftOnGround(hex: string, min: number, ground = GROUND): string {
  for (let t = 0; t <= 1.0001; t += 0.05) {
    const c = mix(hex, "#ffffff", t);
    if (contrast(c, ground) >= min) return c;
  }
  return "#ffffff";
}

export interface BrandTheme {
  /** Accent for text and outlines on the dark ground: ≥ 4.5:1. */
  accent: string;
  /** The inquiry panel's ground: the client's colour, lifted only if it would vanish on our ground. */
  panel: string;
  /** Text on the panel: our black or our white, whichever reads better. */
  onPanel: string;
  /** Livery stripe, 5:3:2, each ≥ 3:1 on the ground. */
  stripe: [string, string, string];
}

/** How far toward white a colour must move to reach `min` on the ground (0 = reads as it is). */
export function liftNeeded(hex: string, min: number, ground = GROUND): number {
  for (let t = 0; t <= 1.0001; t += 0.05) {
    if (contrast(mix(hex, "#ffffff", t), ground) >= min) return t;
  }
  return 1;
}

/** Past this, a lifted colour stops looking like the brand (navy turns periwinkle). */
const MAX_LIFT = 0.2;

export function brandTheme(colors: { primary: string; secondary?: string | null; tertiary?: string | null }): BrandTheme {
  // A dark primary can't lead on a near-black ground without turning into a different colour. When
  // another brand colour reads as it is, that one leads and the dark one moves into the stripe.
  const given = [colors.primary, colors.secondary, colors.tertiary].filter((c): c is string => Boolean(c));
  const lead = liftNeeded(colors.primary, TEXT_MIN) > MAX_LIFT ? given.find((c) => liftNeeded(c, TEXT_MIN) <= MAX_LIFT) : undefined;
  if (lead) {
    const rest = given.filter((c) => c !== lead);
    return brandTheme({ primary: lead, secondary: rest[0] ?? null, tertiary: rest[1] ?? null });
  }
  const primary = colors.primary;
  const panel = contrast(primary, GROUND) >= MARK_MIN ? primary : liftOnGround(primary, MARK_MIN);
  const onPanel = contrast(GROUND, panel) >= contrast(INK_LIGHT, panel) ? GROUND : INK_LIGHT;
  const second = colors.secondary ?? mix(primary, "#ffffff", 0.45);
  const third = colors.tertiary ?? mix(primary, GROUND, 0.35);
  return {
    accent: liftOnGround(primary, TEXT_MIN),
    panel,
    onPanel,
    stripe: [liftOnGround(primary, MARK_MIN), liftOnGround(second, MARK_MIN), liftOnGround(third, MARK_MIN)],
  };
}

/** The CSS custom properties the concept page sets on its root. */
export function themeVars(theme: BrandTheme): Record<string, string> {
  return {
    "--lc-accent": theme.accent,
    "--lc-panel": theme.panel,
    "--lc-on-panel": theme.onPanel,
    "--lc-stripe-1": theme.stripe[0],
    "--lc-stripe-2": theme.stripe[1],
    "--lc-stripe-3": theme.stripe[2],
  };
}

/** Launch Control's own colours, for the proposal page (it is from us, not them). */
export const LAUNCH_CONTROL_THEME: BrandTheme = {
  accent: "#f0c419",
  panel: "#f0c419",
  onPanel: GROUND,
  stripe: ["#f0c419", "#f07d1a", "#e3261d"],
};
