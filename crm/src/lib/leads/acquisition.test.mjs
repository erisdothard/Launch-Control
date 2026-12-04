// What /api/inquiry keeps of the campaign tags the marketing site sends (pure function).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/leads/acquisition.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";

const { readAcquisition, ACQUISITION_CAPS } = await import("./acquisition.ts");

test("keeps the five known tags and nothing else", () => {
  assert.deepEqual(
    readAcquisition({ utm_source: " google ", utm_medium: "cpc", utm_campaign: "spring", ref: "max-01", landing_page: "/racing", gclid: "x", admin: true }),
    { utm_source: "google", utm_medium: "cpc", utm_campaign: "spring", ref: "max-01", landing_page: "/racing" },
  );
});

test("nothing usable is null, not an empty object", () => {
  assert.equal(readAcquisition(undefined), null);
  assert.equal(readAcquisition(null), null);
  assert.equal(readAcquisition("utm_source=google"), null);
  assert.equal(readAcquisition(["google"]), null);
  assert.equal(readAcquisition({}), null);
  assert.equal(readAcquisition({ utm_source: "   ", ref: 42, utm_campaign: { $ne: "" } }), null);
});

test("every value is cut to its cap", () => {
  const long = "a".repeat(5000);
  const kept = readAcquisition({ utm_source: long, utm_medium: long, utm_campaign: long, landing_page: "/" + long });
  assert.equal(kept.utm_source.length, ACQUISITION_CAPS.utm_source);
  assert.equal(kept.utm_medium.length, ACQUISITION_CAPS.utm_medium);
  assert.equal(kept.utm_campaign.length, ACQUISITION_CAPS.utm_campaign);
  assert.equal(kept.landing_page.length, ACQUISITION_CAPS.landing_page);
  // Well inside the column's 2000-byte check.
  assert.ok(JSON.stringify(kept).length < 2000);
});

test("control characters are dropped", () => {
  assert.deepEqual(readAcquisition({ utm_source: "news\u0000letter\r\n", utm_campaign: "\u001b[31mred" }), { utm_source: "newsletter", utm_campaign: "[31mred" });
});

test("a referral code is a plain token or it is nothing", () => {
  assert.deepEqual(readAcquisition({ ref: "Partner_7.a-b" }), { ref: "Partner_7.a-b" });
  assert.equal(readAcquisition({ ref: "<script>" }), null);
  assert.equal(readAcquisition({ ref: "two words" }), null);
});

test("the landing page is a path on our site, without its query", () => {
  assert.deepEqual(readAcquisition({ landing_page: "/racing?utm_source=x#book" }), { landing_page: "/racing" });
  assert.equal(readAcquisition({ landing_page: "https://evil.example/" }), null);
  assert.equal(readAcquisition({ landing_page: "//evil.example" }), null);
  assert.equal(readAcquisition({ landing_page: "racing" }), null);
});
