// The suppression list's entries before they are saved (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/suppression/entries.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// entries.ts imports "@/lib/..." (the tsconfig alias); map it to src/ for plain node.
const SRC = new URL("../../", import.meta.url).href;
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        if (s.startsWith("@/")) return next(${JSON.stringify(SRC)} + s.slice(2) + ".ts", c);
        return next(s, c);
      }`
    )
);
const { normDomain, normCompany, normEmail, usableDomain, manualEntry, leadEntries, readSuppressionCsv, countByKind, categoryFromText } = await import(
  "./entries.ts"
);

test("normalising matches the database's rules", () => {
  assert.equal(normDomain("https://www.Acme.com/about?x=1"), "acme.com");
  assert.equal(normDomain("dana@Acme.com"), "acme.com");
  assert.equal(normDomain("  "), null);
  assert.equal(normCompany("The Acme Co., LLC"), "acme");
  assert.equal(normCompany("Ridge Motorsport Inc."), "ridgemotorsport");
  assert.equal(normCompany("L.L.C."), null);
  assert.equal(normEmail(" Dana@Acme.COM "), "dana@acme.com");
  assert.equal(normEmail("dana at acme"), null);
  assert.equal(usableDomain("gmail.com"), null);
  assert.equal(usableDomain("localhost"), null);
  assert.equal(usableDomain("acme.co.uk"), "acme.co.uk");
});

test("an entry typed by hand", () => {
  assert.deepEqual(manualEntry("domain", "https://www.acme.com/"), { entry: { kind: "domain", value: "acme.com", label: "https://www.acme.com/", note: "", category: null } });
  assert.match(manualEntry("domain", "gmail.com").error, /shared email provider/);
  assert.match(manualEntry("email", "nope").error, /isn't an email/);
  assert.equal(manualEntry("company", "Acme LLC").entry.value, "acme");
  assert.match(manualEntry("company", "  ").error, /Type/);
});

test("a blocked lead writes company, domain and email; free mail is never a domain", () => {
  assert.deepEqual(
    leadEntries({ businessName: "Acme LLC", email: "dana@acme.com", domain: null, website: "https://acme.com" }).map((e) => `${e.kind}:${e.value}`),
    ["company:acme", "domain:acme.com", "email:dana@acme.com"]
  );
  assert.deepEqual(
    leadEntries({ businessName: "Joe's Plumbing", email: "joe@gmail.com", domain: null, website: "" }).map((e) => `${e.kind}:${e.value}`),
    ["company:joesplumbing", "email:joe@gmail.com"]
  );
  assert.deepEqual(leadEntries({ businessName: "", email: "", domain: "gmail.com" }), []);
});

test("CSV: quoted fields, header names, up to three entries a row", () => {
  const csv = [
    "Company Name,Website,Email Address,Notes",
    '"Acme, Inc.",https://www.acme.com/contact,dana@acme.com,"Client since 2019, ""VIP"""',
    "Joe's Plumbing,,joe@gmail.com,",
    "Blue Sky Dental,gmail.com,,",
    ",,,",
    ",,not-an-email,",
    "acme inc,acme.com,,dup",
  ].join("\r\n");
  const r = readSuppressionCsv(csv);
  assert.equal(r.error, null);
  assert.deepEqual(
    r.entries.map((e) => `${e.kind}:${e.value}`),
    ["company:acme", "domain:acme.com", "email:dana@acme.com", "company:joesplumbing", "email:joe@gmail.com", "company:blueskydental"]
  );
  assert.equal(r.entries[0].label, "Acme, Inc.");
  assert.equal(r.entries[0].note, 'Client since 2019, "VIP"');
  assert.deepEqual(countByKind(r.entries), { company: 3, domain: 1, email: 2 });
  // The fully empty row is dropped by the parser (so it isn't counted); the bad address row is skipped with why.
  assert.deepEqual(r.skipped, [{ row: 5, text: "not-an-email", why: '"not-an-email" isn\'t an email address' }]);
  assert.deepEqual(r.notes, [{ row: 4, text: "Blue Sky Dental, gmail.com", why: "gmail.com is a shared email provider, so no website rule" }]);
  assert.equal(r.duplicates, 2);
});

test("CSV: email domain stands in for a missing website; category column", () => {
  const r = readSuppressionCsv("email,category\nsam@lakeview.com,Existing client\nkim@lakeview.com,whatever\n");
  assert.deepEqual(
    r.entries.map((e) => `${e.kind}:${e.value}:${e.category}`),
    ["domain:lakeview.com:existing_relationship", "email:sam@lakeview.com:existing_relationship", "email:kim@lakeview.com:null"]
  );
  assert.equal(categoryFromText("Do not contact"), "do_not_contact");
  assert.equal(categoryFromText("Contacted before"), "contacted_before");
  assert.equal(categoryFromText(""), null);
});

test("CSV: no usable column", () => {
  assert.match(readSuppressionCsv("Phone,City\n555,Nashville\n").error, /Couldn't find/);
});
