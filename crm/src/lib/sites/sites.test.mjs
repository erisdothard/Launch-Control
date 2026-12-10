// Sites: the rules for hand-built sites served at /s/<slug> (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/sites/sites.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const { cleanSourceUrl, cleanCompany, upstreamUrl, siteLink, rehomeHtml, mergeSites, isSiteSlug, canSend, buildState } = await import("./sites.ts");

test("a hosted address is accepted only on the allowed host, as one folder", () => {
  assert.deepEqual(cleanSourceUrl("https://preview.syntraai.tech/acme-racing-shop/"), { sourceUrl: "https://preview.syntraai.tech/acme-racing-shop/", slug: "acme-racing-shop" });
  assert.deepEqual(cleanSourceUrl("preview.syntraai.tech/acme-racing-shop"), { sourceUrl: "https://preview.syntraai.tech/acme-racing-shop/", slug: "acme-racing-shop" });
  for (const bad of [
    "",
    "http://preview.syntraai.tech/acme/",
    "https://example.com/acme/",
    "https://preview.syntraai.tech.example.com/acme/",
    "https://user@preview.syntraai.tech/acme/",
    "https://preview.syntraai.tech:8443/acme/",
    "https://preview.syntraai.tech/",
    "https://preview.syntraai.tech/acme/deeper/",
    "https://preview.syntraai.tech/Acme/",
    "https://preview.syntraai.tech/..%2f..%2f/",
    "https://169.254.169.254/acme/",
    42,
    null,
  ])
    assert.equal(cleanSourceUrl(bad), null, String(bad));
});

test("only this site's own files are fetched", () => {
  const src = "https://preview.syntraai.tech/acme-racing-shop/";
  assert.equal(upstreamUrl(src, []), src);
  assert.equal(upstreamUrl(src, ["img", "car-v2-956.webp"]), `${src}img/car-v2-956.webp`);
  assert.equal(upstreamUrl(src, ["fonts", "Anybody.woff2"]), `${src}fonts/Anybody.woff2`);
  for (const path of [[".."], ["img", ".."], ["img", "..", "x"], ["%2e%2e"], ["a/b"], [".env"], ["img", "a b.png"], ["a", "b", "c", "d", "e", "f", "g"], ["img", "x?y=1"], ["//evil.example"]])
    assert.equal(upstreamUrl(src, path), null, path.join("|"));
  // A stored address that is off the allow list is refused whatever the path.
  assert.equal(upstreamUrl("https://example.com/acme/", []), null);
  assert.equal(upstreamUrl("http://localhost/acme/", ["img", "x.png"]), null);
});

test("slugs, company names and links", () => {
  assert.ok(isSiteSlug("acme-racing-shop"));
  for (const bad of ["Acme", "acme_racing", "-acme", "acme-", "a".repeat(81), "", 4]) assert.ok(!isSiteSlug(bad), String(bad));
  assert.equal(cleanCompany("  Acme   Racing "), "Acme Racing");
  assert.equal(cleanCompany("   "), null);
  assert.equal(cleanCompany("x".repeat(201)), null);
  assert.equal(siteLink("https://crm.example.com/", "acme-racing-shop"), "https://crm.example.com/s/acme-racing-shop");
  assert.throws(() => siteLink("https://crm.example.com", "../admin"));
  assert.equal(siteLink("https://crm.example.com", "acme-racing-shop", "https://sites.example.com/"), "https://sites.example.com/acme-racing-shop");
  assert.equal(siteLink("https://crm.example.com", "acme-racing-shop", " "), "https://crm.example.com/s/acme-racing-shop");
});

test("the page is rehomed: its files resolve under /s/<slug>/ and its own markup is left alone", () => {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><link rel="preload" href="img/a.webp"></head><body><a class="btn" href="#ask">Ask</a><a href='#top'>Top</a><a href="https://example.com/#x">Out</a><img src="img/a.webp"></body></html>`;
  const out = rehomeHtml(html, "acme-racing-shop");
  assert.ok(out.includes(`<head><base href="/s/acme-racing-shop/"><script>`));
  assert.ok(out.includes(`a[href^=\\"#\\"]`), "the stay-on-page script is there");
  assert.equal(out.replace(/<base[^>]*><script>.*?<\/script>/, ""), html, "nothing of the page's own is rewritten");
  assert.equal(rehomeHtml(out, "acme-racing-shop"), out, "a page that has a base is left as it is");
  const noHead = `<html><body><header class="top"><a href="#x">x</a></header></body></html>`;
  assert.equal(rehomeHtml(noHead, "acme-racing-shop"), noHead, "a <header> is not mistaken for the <head>");
  assert.throws(() => rehomeHtml(html, `x"><script>`));
});

test("the list is newest first with one generator build per lead", () => {
  const row = (id, kind, leadId, createdAt) => ({ id, kind, company: id, link: null, leadId, state: "ready", score: null, createdAt });
  const hand = [row("h1", "hand", "L1", "2026-12-10T10:00:00Z")];
  const generated = [row("g-old", "generator", "L1", "2026-12-08T10:00:00Z"), row("g-new", "generator", "L1", "2026-12-10T12:00:00Z"), row("g2", "generator", "L2", "2026-12-09T10:00:00Z")];
  assert.deepEqual(mergeSites(hand, generated).map((r) => r.id), ["g-new", "h1", "g2"]);
  assert.equal(generated.length, 3, "the input isn't changed in place");
  // A site that can't be sent yet goes under the ones that can, however new it is.
  const waiting = { ...row("g3", "generator", "L3", "2026-12-11T10:00:00Z"), state: "not_approved" };
  assert.deepEqual(mergeSites(hand, [...generated, waiting]).map((r) => r.id), ["g-new", "h1", "g2", "g3"]);
  assert.ok(canSend("ready") && canSend("approved") && !canSend("not_approved") && !canSend("needs_photos") && !canSend("building") && !canSend("failed"));
  assert.deepEqual(["queued", "capturing", "building", "reviewing", "ready", "failed"].map(buildState), ["building", "building", "building", "building", "built", "failed"]);
});
