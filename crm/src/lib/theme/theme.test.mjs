// Run: node --experimental-strip-types --test src/lib/theme/theme.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ACCENT_PRESETS, BACKGROUND_PRESETS, DEFAULT_THEME, contrast, isDefaultTheme, normalizeTheme, parseScheme, parseTheme, themeCss, themeVars, toHex, toHsl } from "./theme.ts";

// The CRM's ink colours (src/styles/tokens.css). They don't change with the theme.
const TEXT = "#f1f3f5";
const TEXT_MUTED = "#c3c9cf";
const TEXT_DIM = "#9aa2ab";
const AA = 4.5;

const everySurface = (vars) => ["--color-bg-sidebar", "--color-bg-primary", "--color-bg-card", "--color-bg-secondary", "--color-bg-raised"].map((k) => vars[k]);

test("the default theme reproduces the designed page and highlight", () => {
  const vars = themeVars(DEFAULT_THEME);
  assert.equal(vars["--color-bg-primary"], "#0a0c0e");
  assert.equal(vars["--color-accent"], "#f0c419");
  assert.equal(vars["--color-on-accent"], "#0a0b0c");
});

test("every preset keeps all three ink colours at AA on all five surfaces", () => {
  for (const bg of BACKGROUND_PRESETS) {
    for (const surface of everySurface(themeVars({ background: bg.value, accent: DEFAULT_THEME.accent }))) {
      for (const ink of [TEXT, TEXT_MUTED, TEXT_DIM]) {
        assert.ok(contrast(ink, surface) >= AA, `${bg.name} ${surface} vs ${ink}: ${contrast(ink, surface).toFixed(2)}`);
      }
    }
  }
});

test("the lightest, most saturated page anyone can pick still passes AA", () => {
  for (const wild of ["#ffffff", "#00ff00", "#ff00ff", "#ffff00", "#00ffff", "#3355ff", "#808080"]) {
    for (const surface of everySurface(themeVars({ background: wild, accent: "#f0c419" }))) {
      assert.ok(contrast(TEXT_DIM, surface) >= AA, `${wild} -> ${surface}: ${contrast(TEXT_DIM, surface).toFixed(2)}`);
    }
  }
});

test("button text on any highlight is readable, and the highlight reads on the page", () => {
  const picks = [...ACCENT_PRESETS.map((a) => a.value), "#000000", "#ffffff", "#0000ff", "#ff0000", "#123456"];
  for (const accent of picks) {
    for (const bg of BACKGROUND_PRESETS) {
      const vars = themeVars({ background: bg.value, accent });
      assert.ok(contrast(vars["--color-on-accent"], vars["--color-accent"]) >= AA, `on-accent for ${accent}`);
      assert.ok(contrast(vars["--color-accent"], vars["--color-bg-card"]) >= 3, `${accent} on ${bg.name} card`);
    }
  }
});

test("malformed themes are rejected, never passed into CSS", () => {
  for (const bad of [null, "x", {}, { background: "#fff", accent: "#f0c419" }, { background: "red", accent: "#f0c419" }, { background: "#0a0c0e;}body{display:none", accent: "#f0c419" }, { background: "#0a0c0e" }]) {
    assert.equal(parseTheme(bad), null);
  }
  assert.deepEqual(parseTheme({ background: "#0A0C0E", accent: "#F0C419" }), DEFAULT_THEME);
  assert.match(themeCss(DEFAULT_THEME), /^:root:root:not\(\[data-scheme="light"\]\)\{(--color-[a-z-]+:(#[0-9a-f]{6}|rgba\(\d+, \d+, \d+, 0\.35\));?)+\}$/);
  assert.match(themeCss({ ...DEFAULT_THEME, scheme: "light" }), /^:root:root\[data-scheme="light"\]\{(--color-[a-z-]+:(#[0-9a-f]{6}|rgba\(\d+, \d+, \d+, 0\.35\));?)+\}$/);
  // The scheme is one of two words or absent; anything else is not a theme.
  assert.deepEqual(parseTheme({ background: "#0a0c0e", accent: "#f0c419", scheme: "light" }), { ...DEFAULT_THEME, scheme: "light" });
  assert.deepEqual(parseTheme({ background: "#0a0c0e", accent: "#f0c419", scheme: "dark" }), DEFAULT_THEME);
  for (const bad of ["LIGHT", "sepia", 1, null, "light]{}body{display:none"]) assert.equal(parseTheme({ background: "#0a0c0e", accent: "#f0c419", scheme: bad }), null);
  assert.equal(parseScheme("light"), "light");
  for (const other of ["dark", "", undefined, "Light", "x"]) assert.equal(parseScheme(other), "dark");
});

// ---- Light scheme. The ink colours are read out of tokens.css, so the numbers checked here are
// the ones that ship; nothing is copied into the test by hand.
const tokens = readFileSync(new URL("../../styles/tokens.css", import.meta.url), "utf8");
const lightBlock = tokens.slice(tokens.indexOf(':root[data-scheme="light"] {'));
const darkBlock = tokens.slice(tokens.indexOf(":root {"), tokens.indexOf(':root[data-scheme="light"] {'));
const token = (block, name) => {
  const m = block.match(new RegExp(`${name}: (#[0-9a-f]{6});`));
  assert.ok(m, `${name} is a hex colour in tokens.css`);
  return m[1];
};
const LIGHT_INKS = ["--color-text", "--color-text-muted", "--color-text-dim", "--color-steel", "--color-hot", "--color-warm", "--color-success"];
const light = (background, accent = DEFAULT_THEME.accent) => themeVars({ background, accent, scheme: "light" });

test("light: the tokens.css defaults are exactly what the theme module derives for the default pair", () => {
  const vars = light(DEFAULT_THEME.background);
  for (const name of ["--color-bg-sidebar", "--color-bg-primary", "--color-bg-card", "--color-bg-secondary", "--color-bg-raised", "--color-accent", "--color-on-accent", "--color-accent-fill", "--color-on-accent-fill"]) {
    assert.equal(token(lightBlock, name), vars[name], name);
  }
});

test("light: every ink and meaning colour is AA on all five surfaces, for every preset and any pick", () => {
  const pages = [...BACKGROUND_PRESETS.map((p) => p.value), "#ffffff", "#000000", "#00ff00", "#ff00ff", "#ffff00", "#3355ff", "#808080"];
  for (const page of pages) {
    for (const surface of everySurface(light(page))) {
      for (const name of LIGHT_INKS) {
        const ink = token(lightBlock, name);
        assert.ok(contrast(ink, surface) >= AA, `${name} ${ink} on ${surface} (page ${page}): ${contrast(ink, surface).toFixed(2)}`);
      }
    }
  }
});

test("light: the highlight reads as text on every surface, and button text reads on both its shades", () => {
  const picks = [...ACCENT_PRESETS.map((a) => a.value), "#000000", "#ffffff", "#0000ff", "#ff0000", "#00ff00", "#123456"];
  for (const accent of picks) {
    for (const bg of BACKGROUND_PRESETS) {
      const vars = light(bg.value, accent);
      for (const surface of everySurface(vars)) {
        assert.ok(contrast(vars["--color-accent"], surface) >= AA, `${accent} as ink ${vars["--color-accent"]} on ${surface}: ${contrast(vars["--color-accent"], surface).toFixed(2)}`);
      }
      assert.ok(contrast(vars["--color-on-accent"], vars["--color-accent"]) >= AA, `on-accent for ${accent}`);
      assert.ok(contrast(vars["--color-on-accent-fill"], vars["--color-accent-fill"]) >= AA, `button text on ${accent}`);
    }
  }
});

test("light: surfaces keep their order (sidebar, wells, page, card, raised) and a saved light theme stays light", () => {
  for (const bg of BACKGROUND_PRESETS) {
    const v = light(bg.value);
    const l = (name) => toHsl(v[name]).l;
    assert.ok(l("--color-bg-sidebar") < l("--color-bg-secondary"), bg.name);
    assert.ok(l("--color-bg-secondary") < l("--color-bg-primary"), bg.name);
    assert.ok(l("--color-bg-primary") < l("--color-bg-card"), bg.name);
    assert.ok(l("--color-bg-card") <= l("--color-bg-raised"), bg.name);
  }
  assert.equal(normalizeTheme({ ...DEFAULT_THEME, scheme: "light" }).scheme, "light");
  assert.equal(isDefaultTheme({ ...DEFAULT_THEME, scheme: "light" }), false);
  assert.equal(isDefaultTheme(DEFAULT_THEME), true);
  // The picked colours themselves are stored the same in both schemes.
  assert.equal(normalizeTheme({ background: "#07140e", accent: "#b6e04a", scheme: "light" }).background, normalizeTheme({ background: "#07140e", accent: "#b6e04a" }).background);
});

test("dark: the tokens.css surfaces are what the theme module derives, and every preset is already inside the limits", () => {
  const vars = themeVars(DEFAULT_THEME);
  for (const name of ["--color-bg-sidebar", "--color-bg-primary", "--color-bg-card", "--color-bg-secondary", "--color-bg-raised", "--color-accent"]) {
    assert.equal(token(darkBlock, name), vars[name], name);
  }
  // A preset that normalising would move could never show as the selected chip in Settings.
  for (const bg of BACKGROUND_PRESETS) assert.equal(normalizeTheme({ background: bg.value, accent: DEFAULT_THEME.accent }).background, bg.value, bg.name);
  // Colours saved under the two presets' earlier values land on today's presets.
  assert.equal(normalizeTheme({ background: "#07140e", accent: DEFAULT_THEME.accent }).background, BACKGROUND_PRESETS.find((p) => p.name === "Emerald").value);
  assert.equal(normalizeTheme({ background: "#061514", accent: DEFAULT_THEME.accent }).background, BACKGROUND_PRESETS.find((p) => p.name === "Viridian").value);
});

test("dark: the meaning colours in tokens.css are AA on all five surfaces of every preset", () => {
  for (const bg of BACKGROUND_PRESETS) {
    for (const surface of everySurface(themeVars({ background: bg.value, accent: DEFAULT_THEME.accent }))) {
      for (const name of ["--color-hot", "--color-warm", "--color-success", "--color-steel"]) {
        const ink = token(darkBlock, name);
        assert.ok(contrast(ink, surface) >= AA, `${name} on ${surface}: ${contrast(ink, surface).toFixed(2)}`);
      }
    }
  }
  // The dark ink constants this file checks against are the ones in tokens.css.
  assert.equal(token(darkBlock, "--color-text"), TEXT);
  assert.equal(token(darkBlock, "--color-text-muted"), TEXT_MUTED);
  assert.equal(token(darkBlock, "--color-text-dim"), TEXT_DIM);
});

test("hex and hsl convert both ways", () => {
  for (const hex of ["#0a0c0e", "#f0c419", "#07140e", "#c6ccd3", "#000000", "#ffffff"]) assert.equal(toHex(toHsl(hex)), hex);
  assert.deepEqual(normalizeTheme(DEFAULT_THEME), DEFAULT_THEME);
});
