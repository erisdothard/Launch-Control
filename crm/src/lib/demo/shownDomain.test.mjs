// The demo never names the real sending domain (pure functions).
// Run: node --experimental-strip-types --test src/lib/demo/shownDomain.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { domainOf, shownLogin, shownSendingDomain } from "./shownDomain.ts";

const REAL = "golaunchcontrol.com";

test("the live CRM names its configured sending domain", () => {
  assert.equal(shownSendingDomain({ demo: false, configured: REAL, addresses: ["hello@northlineperformance.com"] }), REAL);
  assert.equal(shownSendingDomain({ demo: false, configured: "Mail.Acme.com ", addresses: [] }), "mail.acme.com");
});

test("the demo names the demo company's own domain, never the real one", () => {
  assert.equal(shownSendingDomain({ demo: true, configured: REAL, addresses: ["Hello@NorthlinePerformance.com"] }), "northlineperformance.com");
  // A demo row on the real domain is skipped for the company's own.
  assert.equal(shownSendingDomain({ demo: true, configured: REAL, addresses: [`max@${REAL}`, `x@reply.${REAL}`, null, "hello@apexkarting.com"] }), "apexkarting.com");
  // Nothing to go on: no domain is named at all.
  assert.equal(shownSendingDomain({ demo: true, configured: REAL, addresses: [`max@${REAL}`, "", "not an address"] }), null);
  assert.equal(shownSendingDomain({ demo: true, configured: REAL, addresses: [] }), null);
});

test("the demo visitor's login is shown at the demo company's domain", () => {
  assert.equal(shownLogin(`demo@${REAL}`, true, "northlineperformance.com"), "demo@northlineperformance.com");
  assert.equal(shownLogin(`demo@${REAL}`, true, null), `demo@${REAL}`);
  assert.equal(shownLogin(`max@${REAL}`, false, "northlineperformance.com"), `max@${REAL}`);
});

test("domainOf reads an address and refuses anything else", () => {
  assert.equal(domainOf(" Dana@Acme.co.uk "), "acme.co.uk");
  assert.equal(domainOf("no-at-sign"), null);
  assert.equal(domainOf("a@b"), null);
  assert.equal(domainOf(null), null);
});
