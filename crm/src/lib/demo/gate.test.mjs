// Who gets through the team check, and which database client server work runs with, on the live
// CRM and on the client demo (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/demo/gate.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { isDemoSeedDomain, pickAdminClient, resolveCrmUser } from "./gate.ts";
import { isDemoMode } from "./mode.ts";

const never = (name) => async () => {
  throw new Error(`${name} must not be called`);
};
const yes = async () => true;
const no = async () => false;

// ---- live deployment: exactly the old rule -------------------------------------------------------

test("live: on the allowlist gets their address back, lower-cased", async () => {
  const seen = [];
  const email = await resolveCrmUser({ demo: false, email: " Max@GoLaunchControl.com ", allowlisted: async (e) => (seen.push(e), true), demoAllowlisted: never("demo check") });
  assert.equal(email, "max@golaunchcontrol.com");
  assert.deepEqual(seen, ["max@golaunchcontrol.com"]);
});

test("live: signed in but not on the allowlist is refused", async () => {
  assert.equal(await resolveCrmUser({ demo: false, email: "stranger@example.com", allowlisted: no, demoAllowlisted: never("demo check") }), null);
});

test("live: nobody signed in is refused without asking anything", async () => {
  for (const email of [null, undefined, "", "   "]) {
    assert.equal(await resolveCrmUser({ demo: false, email, allowlisted: never("allowlist"), demoAllowlisted: never("demo check") }), null);
  }
});

test("live: no service key means nobody passes, and the demo check is never asked", async () => {
  assert.equal(await resolveCrmUser({ demo: false, email: "max@golaunchcontrol.com", allowlisted: null, demoAllowlisted: never("demo check") }), null);
});

test("live: a demo check that would say yes changes nothing", async () => {
  assert.equal(await resolveCrmUser({ demo: false, email: "stranger@example.com", allowlisted: null, demoAllowlisted: yes }), null);
  assert.equal(await resolveCrmUser({ demo: false, email: "stranger@example.com", allowlisted: no, demoAllowlisted: yes }), null);
});

test("live: an allowlist answer that isn't exactly true is a refusal", async () => {
  for (const answer of [undefined, null, 1, "true", {}]) {
    assert.equal(await resolveCrmUser({ demo: false, email: "max@golaunchcontrol.com", allowlisted: async () => answer, demoAllowlisted: never("demo check") }), null);
  }
});

// ---- demo deployment --------------------------------------------------------------------------------

test("demo without the service key: the signed-in demo visitor passes when demo.is_crm_user() says so", async () => {
  assert.equal(await resolveCrmUser({ demo: true, email: "Demo@GoLaunchControl.com", allowlisted: null, demoAllowlisted: yes }), "demo@golaunchcontrol.com");
});

test("demo without the service key: not on demo.crm_users is refused", async () => {
  assert.equal(await resolveCrmUser({ demo: true, email: "stranger@example.com", allowlisted: null, demoAllowlisted: no }), null);
  for (const answer of [undefined, null, "true", 1]) {
    assert.equal(await resolveCrmUser({ demo: true, email: "stranger@example.com", allowlisted: null, demoAllowlisted: async () => answer }), null);
  }
});

test("demo: nobody signed in is refused without asking anything", async () => {
  assert.equal(await resolveCrmUser({ demo: true, email: null, allowlisted: null, demoAllowlisted: never("demo check") }), null);
});

test("demo with a service key: the service-role allowlist decides, as on live", async () => {
  assert.equal(await resolveCrmUser({ demo: true, email: "demo@golaunchcontrol.com", allowlisted: yes, demoAllowlisted: never("demo check") }), "demo@golaunchcontrol.com");
  assert.equal(await resolveCrmUser({ demo: true, email: "stranger@example.com", allowlisted: no, demoAllowlisted: never("demo check") }), null);
});

// ---- which client server work runs with ---------------------------------------------------------------

test("live: the service client when there is one, otherwise nothing; the visitor's client is never built", async () => {
  const service = { name: "service" };
  assert.equal(await pickAdminClient(service, false, never("visitor client")), service);
  assert.equal(await pickAdminClient(null, false, never("visitor client")), null);
});

test("demo: the service client when there is one, otherwise the visitor's", async () => {
  const service = { name: "service" };
  const visitor = { name: "visitor" };
  assert.equal(await pickAdminClient(service, true, never("visitor client")), service);
  assert.equal(await pickAdminClient(null, true, async () => visitor), visitor);
  assert.equal(await pickAdminClient(null, true, async () => null), null);
});

// ---- the flag itself --------------------------------------------------------------------------------------

test("demo mode is on only for NEXT_PUBLIC_DEMO_MODE=1", () => {
  const before = process.env.NEXT_PUBLIC_DEMO_MODE;
  try {
    for (const [value, expected] of [[undefined, false], ["", false], ["0", false], ["true", false], ["yes", false], [" 1", false], ["1", true]]) {
      if (value === undefined) delete process.env.NEXT_PUBLIC_DEMO_MODE;
      else process.env.NEXT_PUBLIC_DEMO_MODE = value;
      assert.equal(isDemoMode(), expected, `NEXT_PUBLIC_DEMO_MODE=${JSON.stringify(value)}`);
    }
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_DEMO_MODE;
    else process.env.NEXT_PUBLIC_DEMO_MODE = before;
  }
});

test("the reserved .example domain counts as deliverable only in the demo", () => {
  assert.equal(isDemoSeedDomain("redlinehollowkarting.example", true), true);
  assert.equal(isDemoSeedDomain("Example", true), true);
  assert.equal(isDemoSeedDomain("redlinehollowkarting.example", false), false);
  assert.equal(isDemoSeedDomain("example.com", true), false);
  assert.equal(isDemoSeedDomain("notexample", true), false);
  assert.equal(isDemoSeedDomain("gmail.com", true), false);
});
