// Build proposal: the content schema, the private-link token and the brand theme (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/proposals/proposals.test.mjs
// The fixtures are fictional and are also read by tools/leadgen/tests/test_proposal.py.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

const SRC = new URL("../../", import.meta.url).href;
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        if (s.startsWith("@/")) return next(${JSON.stringify(SRC)} + s.slice(2) + ".ts", c);
        if (s.startsWith("./") && !s.endsWith(".ts") && c.parentURL?.endsWith(".ts")) return next(s + ".ts", c);
        return next(s, c);
      }`
    )
);
const { parseSiteContent, parseProposalContent, parseCapturedView, fillReply, navItems } = await import("./schema.ts");
const { newProposalToken, isProposalToken, proposalLinks, PROPOSAL_TOKEN } = await import("./token.ts");
const { brandTheme, contrast, GROUND, liftOnGround } = await import("./theme.ts");

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const clone = (v) => structuredClone(v);

// --- schema -------------------------------------------------------------------------------------------

test("the shared site fixture parses, with defaults filled", () => {
  const r = parseSiteContent(fixture("site.json"));
  assert.equal(r.ok, true, r.error);
  const offers = r.value.sections[0];
  assert.equal(offers.kind, "offers");
  assert.equal(offers.items[1].confirm, false);
  assert.deepEqual(offers.items[1].points, []);
  assert.equal(r.value.inquiry.paths[0].fields[0].required, false);
});

test("the shared proposal fixture parses", () => {
  const r = parseProposalContent(fixture("proposal.json"));
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.value.sections.map((s) => s.id), ["today", "site", "crm", "next"]);
});

test("a bad colour, an unknown section kind or a javascript: link is refused", () => {
  const a = clone(fixture("site.json"));
  a.brand.colors.primary = "blue";
  assert.equal(parseSiteContent(a).ok, false);
  const b = clone(fixture("site.json"));
  b.sections[0].kind = "carousel";
  assert.equal(parseSiteContent(b).ok, false);
  const c = clone(fixture("site.json"));
  c.contact.links[0].href = "javascript:alert(1)";
  const r = parseSiteContent(c);
  assert.equal(r.ok, false);
  assert.match(r.error, /contact\.links\.0\.href/);
});

test("too many sections, an empty title or an over-long hero title is refused", () => {
  const a = clone(fixture("site.json"));
  a.sections = [...a.sections, ...a.sections];
  assert.equal(parseSiteContent(a).ok, false);
  const b = clone(fixture("site.json"));
  b.sections[1].title = "   ";
  assert.equal(parseSiteContent(b).ok, false);
  const c = clone(fixture("site.json"));
  c.hero.title = "x".repeat(91);
  assert.equal(parseSiteContent(c).ok, false);
});

test("proposal sections must be the four, in order", () => {
  const p = clone(fixture("proposal.json"));
  p.sections.reverse();
  assert.equal(parseProposalContent(p).ok, false);
  const q = clone(fixture("proposal.json"));
  q.sections.pop();
  assert.equal(parseProposalContent(q).ok, false);
});

test("captured view tolerates junk and keeps good shots", () => {
  assert.deepEqual(parseCapturedView(null), { current: null, concept: null });
  const v = parseCapturedView({ concept: { desktop: { src: "https://x.test/a.png", width: 1440, height: 900 }, mobile: "nope" }, current: 4 });
  assert.equal(v.current, null);
  assert.equal(v.concept.desktop.width, 1440);
  assert.equal(v.concept.mobile, null);
});

test("fillReply fills name and path and leaves other braces", () => {
  assert.equal(fillReply("Hi {name}, re {path} {x}", { name: "Sam", path: "Drive" }), "Hi Sam, re Drive {x}");
});

test("nav takes at most three sections", () => {
  const r = parseSiteContent(fixture("site.json"));
  assert.equal(navItems(r.value).length, 3);
});

// --- token --------------------------------------------------------------------------------------------

test("a new token is 43 url-safe characters and different each time", () => {
  const a = newProposalToken();
  const b = newProposalToken();
  assert.match(a, PROPOSAL_TOKEN);
  assert.notEqual(a, b);
  assert.equal(isProposalToken(a), true);
});

test("token from fixed bytes is deterministic; short randomness is refused", () => {
  const t = newProposalToken((n) => Buffer.alloc(n, 255));
  assert.equal(t, "_".repeat(42) + "8");
  assert.throws(() => newProposalToken(() => Buffer.alloc(8)));
});

test("anything not token-shaped is refused", () => {
  for (const bad of [null, 42, "", "short", "a".repeat(44), "a".repeat(42) + "/", "../" + "a".repeat(40)]) {
    assert.equal(isProposalToken(bad), false, String(bad));
  }
});

test("links are built under the base without double slashes", () => {
  const t = newProposalToken();
  assert.deepEqual(proposalLinks("https://crm.example.com/", t), {
    concept: `https://crm.example.com/p/${t}`,
    proposal: `https://crm.example.com/p/${t}/proposal`,
  });
  assert.throws(() => proposalLinks("https://crm.example.com", "nope"));
});

// --- theme --------------------------------------------------------------------------------------------

test("a dark brand colour is lifted to readable text on the ground", () => {
  const t = brandTheme({ primary: "#0a1f5c" });
  assert.ok(contrast(t.accent, GROUND) >= 4.5);
  assert.ok(contrast(t.panel, GROUND) >= 3);
  assert.ok(contrast(t.onPanel, t.panel) >= 4.5, `${t.onPanel} on ${t.panel}`);
  for (const s of t.stripe) assert.ok(contrast(s, GROUND) >= 3);
});

test("a light brand colour keeps its value and takes dark ink", () => {
  const t = brandTheme({ primary: "#f0c419", secondary: "#f07d1a", tertiary: "#e3261d" });
  assert.equal(t.accent, "#f0c419");
  assert.equal(t.panel, "#f0c419");
  assert.equal(t.onPanel, GROUND);
});

test("a dark primary gives the lead to a brand colour that reads as it is", () => {
  const t = brandTheme({ primary: "#001ca8", secondary: "#f4d21f", tertiary: "#ee2c3b" });
  assert.equal(t.accent, "#f4d21f");
  assert.equal(t.panel, "#f4d21f");
  assert.equal(t.onPanel, GROUND);
  for (const s of t.stripe) assert.ok(contrast(s, GROUND) >= 3);
});

test("lifting never goes past white", () => {
  assert.equal(liftOnGround("#000000", 21), "#ffffff");
});

// --- the concept's own look (never Launch Control's) -------------------------------------------------

const { conceptTheme, conceptVars, heroLayout, needsPhoto } = await import("./conceptTheme.ts");
const DESIGNS = [
  { ground: "dark", type: "condensed", shape: "square", hero: "photo", headings: "upper" },
  { ground: "light", type: "slab", shape: "soft", hero: "split", headings: "normal" },
  { ground: "light", type: "serif", shape: "round", hero: "type", headings: "normal" },
  { ground: "dark", type: "modern", shape: "soft", hero: "photo", headings: "normal" },
];
const BRANDS = [
  { primary: "#f5d130", secondary: "#d7282f", tertiary: null },
  { primary: "#0a1f5c", secondary: "#f4d21f", tertiary: null },
  { primary: "#c8102e", secondary: null, tertiary: null },
  { primary: "#1d6b3a", secondary: "#e8e2d0", tertiary: null },
];

test("a row built before the design existed still parses and gets a look", () => {
  const r = parseSiteContent(fixture("site.json"));
  assert.ok(r.ok, r.error);
  assert.equal(r.value.design.ground, "dark");
});

test("every ground and brand colour gives readable text, buttons and panel", () => {
  for (const design of DESIGNS) {
    for (const colors of BRANDS) {
      const t = conceptTheme(colors, design);
      const at = `${colors.primary} on ${design.ground}`;
      assert.ok(contrast(t.text, t.bg) >= 7, `text ${at}`);
      assert.ok(contrast(t.muted, t.bg) >= 4.5, `muted ${at}`);
      assert.ok(contrast(t.accent, t.bg) >= 4.5, `accent ${at}`);
      assert.ok(contrast(t.onAccent, t.accentFill) >= 4.5, `button ${at}`);
      assert.ok(contrast(t.onPanel, t.panel) >= 4.5, `panel ${at}`);
    }
  }
});

test("the concept never takes a Launch Control face", () => {
  for (const design of DESIGNS) {
    const vars = Object.values(conceptVars(conceptTheme(BRANDS[0], design), design)).join(" ");
    assert.doesNotMatch(vars, /font-sora|font-michroma|font-chivo/i);
  }
});

test("a photo is never shown larger than its file allows", () => {
  const photo = { ground: "dark", type: "modern", shape: "soft", hero: "photo", headings: "normal" };
  assert.equal(heroLayout(photo, { width: 2400 }), "photo");
  assert.equal(heroLayout(photo, { width: 1500 }), "split");
  assert.equal(heroLayout(photo, { width: 600 }), "type");
  assert.equal(heroLayout(photo, null), "type");
});

test("quiet text reads on every ground it sits on", () => {
  for (const design of DESIGNS) {
    for (const colors of BRANDS) {
      const t = conceptTheme(colors, design);
      for (const ground of [t.bg, t.surface, t.elevated]) {
        assert.ok(contrast(t.muted, ground) >= 4.5, `muted ${colors.primary} ${design.ground}`);
        assert.ok(contrast(t.subtle, ground) >= 4.5, `subtle ${colors.primary} ${design.ground}`);
      }
    }
  }
});

test("a build with a good photo always shows it", () => {
  const type = { ground: "dark", type: "modern", shape: "soft", hero: "type", headings: "normal" };
  assert.equal(heroLayout(type, { width: 2400 }), "split");
});

test("the photo rule: no real photo on the first screen means it is not sent", () => {
  const design = { ground: "dark", type: "modern", shape: "soft", hero: "photo", headings: "normal" };
  assert.equal(needsPhoto({ design, hero: { image: null } }), true);
  assert.equal(needsPhoto({ design, hero: { image: { width: 640 } } }), true);
  assert.equal(needsPhoto({ design, hero: { image: { width: 1500 } } }), false);
});

// --- the written page ---------------------------------------------------------------------------------

const { isSiteHtmlPath, sitePageHeaders, sitePagePath } = await import("./sitePage.ts");

test("only the paths the worker writes are read from storage", () => {
  assert.equal(isSiteHtmlPath("0b4f2d6e-1c3a-4b5d-8e9f-0a1b2c3d4e5f/site/index-AbC_d-12xyz9.html"), true);
  assert.equal(isSiteHtmlPath("0b4f2d6e-1c3a-4b5d-8e9f-0a1b2c3d4e5f/../other/index-AbCd12xyz9.html"), false);
  assert.equal(isSiteHtmlPath("0b4f2d6e-1c3a-4b5d-8e9f-0a1b2c3d4e5f/site/index-AbCd12xyz9.svg"), false);
  assert.equal(isSiteHtmlPath(null), false);
});

test("the written page is served sandboxed, unindexed, uncached, with no referrer", () => {
  const SITE_PAGE_HEADERS = sitePageHeaders("https://abc.supabase.co/");
  const csp = SITE_PAGE_HEADERS["content-security-policy"];
  assert.match(csp, /^sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox; /);
  assert.ok(!csp.includes("allow-forms") && !csp.includes("allow-same-origin"));
  for (const d of ["default-src 'none'", "img-src https://abc.supabase.co", "font-src https://abc.supabase.co", "connect-src 'none'", "form-action 'none'", "base-uri 'none'"]) assert.ok(csp.includes(d), d);
  assert.equal(SITE_PAGE_HEADERS["x-robots-tag"], "noindex, nofollow");
  assert.equal(SITE_PAGE_HEADERS["referrer-policy"], "no-referrer");
  assert.equal(SITE_PAGE_HEADERS["cache-control"], "no-store");
  assert.equal(sitePagePath("t".repeat(43)), `/p/${"t".repeat(43)}/site`);
});
