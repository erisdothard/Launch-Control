// The Analytics page's definitions and maths (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/analytics/analytics.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";

// report.ts imports "@/lib/..." (the tsconfig alias); map it to src/ for plain node.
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
const { buildReport, formatShare, formatMoney, share, roleOf, normalizeSubject, rankGroups, outreachKnown } = await import("./report.ts");
const { POSITIVE_RATE_EVERYONE, POSITIVE_REPLY_CATEGORIES, LATER_REPLY_CATEGORY, FUNNEL, MONEY, DIMENSIONS, DIMENSION_ORDER, PAGE, NOTES, ROLES, GROUP_LABELS, COLUMNS, MAX_GROUP_ROWS } =
  await import("./definitions.ts");

const NOTHING = { leads: [], qualifiedUnlinked: 0, outreach: [], meetingLeadIds: [], deals: [], customerLeadIds: [], proposals: 0, costs: null, campaigns: [] };
const lead = (id, extra = {}) => ({ id, segment: null, contactTitle: null, qualified: false, ...extra });
const reach = (leadId, extra = {}) => ({
  leadId, emailsSent: 1, emailsFailed: 0, firstCampaignId: null, firstSubject: "Hello", replies: 0, positiveReplies: 0, laterReplies: 0, unlabelledReplies: 0, ...extra,
});
const row = (report, key) => report.funnel.find((r) => r.key === key) ?? report.money.find((r) => r.key === key);
const table = (report, dimension) => report.tables.find((t) => t.dimension === dimension);

test("positive means interested, pricing or more information; later stands apart", () => {
  assert.deepEqual([...POSITIVE_REPLY_CATEGORIES], ["interested", "pricing", "more_info"]);
  assert.equal(POSITIVE_REPLY_CATEGORIES.includes(LATER_REPLY_CATEGORY), false);
});

test("the database view counts the same positive labels as the page", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261205000001_analytics_capture.sql", import.meta.url), "utf8");
  const match = sql.match(/reply_category in \(([^)]*)\)\) as positive_replies/);
  assert.ok(match, "positive_replies filter not found in the migration");
  const inSql = match[1].split(",").map((s) => s.trim().replace(/'/g, ""));
  assert.deepEqual(inSql.sort(), [...POSITIVE_REPLY_CATEGORIES].sort());
  assert.match(sql, new RegExp(`reply_category = '${LATER_REPLY_CATEGORY}'\\) as later_replies`));
});

test("every number has a label and a definition, and none talks about time or speed", () => {
  const entries = [...Object.values(FUNNEL), ...Object.values(MONEY), ...Object.values(DIMENSIONS)];
  for (const e of entries) {
    assert.ok(e.label.length > 0);
    assert.ok(e.definition.length > 20, `${e.label} needs a real definition`);
  }
  const strings = [];
  const walk = (v) => {
    if (typeof v === "string") strings.push(v);
    else if (typeof v === "function") strings.push(String(v(2, 3, "open")));
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  [FUNNEL, MONEY, DIMENSIONS, PAGE, NOTES, ROLES, GROUP_LABELS, COLUMNS].forEach(walk);
  const banned = /\b(seconds?|minutes?|hours?|days?|weeks?|months?|years?|overnight|faster|fast|quick(ly)?|instant(ly)?|speed|soon|time saved)\b/i;
  for (const s of strings) assert.doesNotMatch(s, banned, s);
  assert.doesNotMatch(strings.join(" "), /!/);
});

test("the labels say what the numbers really are", () => {
  assert.match(FUNNEL.emails.label, /not bounced/);
  assert.match(FUNNEL.emails.definition, /no delivery receipt/);
  assert.equal(MONEY.wonValue.label, "Won deal value");
  assert.match(MONEY.wonValue.definition, /not money received/);
});

test("share never divides by nothing and never passes 100%", () => {
  assert.equal(share(1, 0), null);
  assert.equal(share(0, 0), null);
  assert.equal(share(-1, 5), null);
  assert.equal(share(1, 4), 0.25);
  assert.equal(share(9, 4), 1);
});

test("a rate is counts while the group is small and a percentage once it is not", () => {
  assert.equal(formatShare(0, 0), null);
  assert.equal(formatShare(3, 14), "3 of 14");
  assert.equal(formatShare(0, 19), "0 of 19");
  assert.equal(formatShare(5, 20), "25% (5 of 20)");
  assert.equal(formatShare(42, 200), "21% (42 of 200)");
  assert.equal(formatShare(1, 250), "0.4% (1 of 250)");
  assert.equal(formatShare(0, 250), "0% (0 of 250)");
  assert.equal(formatShare(1200, 2400), "50% (1,200 of 2,400)");
});

test("money prints whole dollars, and cents only for a small uneven amount", () => {
  assert.equal(formatMoney(18000), "$18,000");
  assert.equal(formatMoney(12.5), "$12.50");
  assert.equal(formatMoney(250.4), "$250");
});

test("an empty CRM is empty, not a column of zeros", () => {
  const report = buildReport(NOTHING);
  assert.equal(report.empty, true);
  assert.equal(row(report, "positiveRate").text, NOTES.noOneEmailed);
  assert.equal(row(report, "positiveRate").known, false);
  assert.equal(row(report, "later").known, false);
  assert.equal(row(report, "pipelineValue").text, NOTES.pipelineNone);
  assert.equal(row(report, "wonValue").text, NOTES.wonNone);
  for (const t of report.tables) assert.equal(t.rows.length, 0);
});

test("costs are 'not tracked' until a price exists, never 0", () => {
  const none = buildReport({ ...NOTHING, leads: [lead("a", { qualified: true })] });
  assert.equal(row(none, "costPerQualified").text, PAGE.notTracked);
  assert.equal(row(none, "costPerQualified").known, false);
  assert.equal(row(none, "costPerCustomer").text, PAGE.notTracked);

  const empty = buildReport({ ...NOTHING, leads: [lead("a", { qualified: true })], costs: { total: 0, pricedEntries: 0, unpricedEntries: 0 } });
  assert.equal(row(empty, "costPerQualified").text, PAGE.notTracked);
  assert.equal(row(empty, "costPerQualified").note, NOTES.costNone);

  const usageOnly = buildReport({ ...NOTHING, leads: [lead("a", { qualified: true })], costs: { total: 0, pricedEntries: 0, unpricedEntries: 3 } });
  assert.equal(row(usageOnly, "costPerQualified").text, PAGE.notTracked);
  assert.match(row(usageOnly, "costPerQualified").note, /3 usage entries are logged without a price/);

  const priced = buildReport({
    ...NOTHING,
    leads: [lead("a", { qualified: true }), lead("b", { qualified: true }), lead("c")],
    qualifiedUnlinked: 2,
    customerLeadIds: ["a"],
    costs: { total: 300, pricedEntries: 2, unpricedEntries: 1 },
  });
  assert.equal(row(priced, "qualified").value, 4);
  assert.equal(row(priced, "costPerQualified").text, "$75");
  assert.match(row(priced, "costPerQualified").note, /real figure is higher/);
  assert.equal(row(priced, "costPerCustomer").text, "$300");

  const noCustomers = buildReport({ ...NOTHING, leads: [lead("a", { qualified: true })], costs: { total: 300, pricedEntries: 1, unpricedEntries: 0 } });
  assert.equal(row(noCustomers, "costPerCustomer").text, NOTES.costNoCustomers);
  assert.equal(row(noCustomers, "costPerCustomer").known, false);
});

test("proposals say 'not recorded' when the database is not recording them", () => {
  const report = buildReport({ ...NOTHING, outreach: [reach("a")], proposals: null });
  assert.equal(row(report, "proposals").value, null);
  assert.equal(row(report, "proposals").text, PAGE.notRecorded);
  assert.equal(row(report, "proposals").note, NOTES.proposalsNotRecorded);
  assert.equal(row(buildReport({ ...NOTHING, outreach: [reach("a")], proposals: 2 }), "proposals").text, "2");
});

test("the funnel counts people for replies and emails for sends", () => {
  const report = buildReport({
    ...NOTHING,
    leads: [lead("a"), lead("b"), lead("c"), lead("d")],
    outreach: [
      reach("a", { emailsSent: 3, replies: 2, positiveReplies: 2 }),
      reach("b", { emailsSent: 2, emailsFailed: 1, replies: 1, laterReplies: 1 }),
      reach("c", { replies: 1, unlabelledReplies: 1 }),
      // Tried and failed: never reached, so not a person emailed.
      reach("d", { emailsSent: 0, emailsFailed: 1 }),
    ],
    meetingLeadIds: ["a", "a"],
    deals: [{ leadId: "a", value: 18000, stage: "won" }, { leadId: "b", value: 0, stage: "inquiry" }, { leadId: null, value: 4000, stage: "proposal" }],
    customerLeadIds: ["a"],
    proposals: 1,
  });
  assert.equal(report.empty, false);
  assert.deepEqual(report.funnel.map((r) => r.key), ["qualified", "emails", "interested", "meetings", "opportunities", "proposals", "customers"]);
  assert.equal(row(report, "emails").value, 6);
  assert.equal(row(report, "emails").note, "to 3 people · 2 more failed or bounced");
  assert.equal(row(report, "interested").value, 1);
  assert.match(row(report, "interested").note, /1 reply has no label yet/);
  assert.equal(row(report, "meetings").value, 2);
  assert.equal(row(report, "opportunities").value, 3);
  assert.equal(row(report, "customers").value, 1);
  assert.equal(row(report, "positiveRate").text, "1 of 3");
  assert.equal(row(report, "later").text, "1");
  assert.equal(row(report, "pipelineValue").text, "$4,000");
  assert.match(row(report, "pipelineValue").note, /1 of 2 open deals has no value typed in/);
  assert.equal(row(report, "wonValue").text, "$18,000");
  assert.equal(row(report, "wonValue").note, null);
});

// Review fix, 2026-12-04: the rate divided by everyone emailed, replies by hand to people who wrote
// to us first included, which made the outreach look worse than it was.
test("the positive reply rate counts only people we wrote to first", () => {
  const facts = {
    ...NOTHING,
    leads: [lead("cold1"), lead("cold2"), lead("cold3"), lead("inquiry1"), lead("inquiry2")],
    outreach: [
      reach("cold1", { weWroteFirst: true, firstCampaignId: "c1", replies: 1, positiveReplies: 1 }),
      reach("cold2", { weWroteFirst: true, firstCampaignId: "c1" }),
      reach("cold3", { weWroteFirst: true }),
      // They wrote to us; we answered by hand. One of them is keen. Neither is outreach.
      reach("inquiry1", { weWroteFirst: false, replies: 1, positiveReplies: 1 }),
      reach("inquiry2", { weWroteFirst: false }),
    ],
    campaigns: [{ id: "c1", name: "Karting tracks" }],
  };
  const report = buildReport(facts);
  assert.equal(row(report, "positiveRate").text, "1 of 3"); // was "2 of 5"
  assert.equal(row(report, "positiveRate").definition, MONEY.positiveRate.definition);
  assert.match(row(report, "positiveRate").note, /2 people who wrote to us first are not counted here/);
  // The counts of people and emails are still everyone: only the rate is narrowed.
  assert.equal(row(report, "emails").value, 5);
  assert.equal(row(report, "interested").value, 2);
  // Tables: Emailed, Replied and Positive are the same people as the rate.
  const oneAtATime = table(report, "campaign").rows.find((r) => r.label === GROUP_LABELS.noCampaign);
  assert.deepEqual([oneAtATime.emailed, oneAtATime.replied, oneAtATime.positive], [1, 0, 0]);
  assert.equal(outreachKnown(facts.outreach), true);
});

test("until the database says who wrote first, the rate covers everyone and says so", () => {
  const report = buildReport({ ...NOTHING, outreach: [reach("a", { replies: 1, positiveReplies: 1 }), reach("b")] });
  assert.equal(row(report, "positiveRate").text, "1 of 2");
  assert.equal(row(report, "positiveRate").definition, POSITIVE_RATE_EVERYONE);
  assert.match(POSITIVE_RATE_EVERYONE, /includes people who wrote to us first/);
  assert.match(MONEY.positiveRate.definition, /people we wrote to first/);
});

test("the view's rule for who wrote first matches the website lead source", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261205000041_analytics_outreach_only.sql", import.meta.url), "utf8");
  const types = readFileSync(new URL("../store/types.ts", import.meta.url), "utf8");
  const source = types.match(/WEBSITE_LEAD_SOURCE = "([^"]+)"/)?.[1];
  assert.ok(source);
  assert.ok(sql.includes(`coalesce(l.source, '') <> '${source}') as we_wrote_first`));
  // The positive labels are still the page's own list.
  const inSql = sql.match(/reply_category in \(([^)]*)\)\) as positive_replies/)[1].split(",").map((s) => s.trim().replace(/'/g, ""));
  assert.deepEqual(inSql.sort(), [...POSITIVE_REPLY_CATEGORIES].sort());
});

test("meetings say they are events, with how many leads and how many were never emailed", () => {
  const report = buildReport({ ...NOTHING, outreach: [reach("a")], meetingLeadIds: ["a", "a", "walk-in"] });
  assert.equal(row(report, "meetings").value, 3);
  assert.equal(row(report, "meetings").note, "with 2 leads · 1 lead here was never emailed");
  assert.match(FUNNEL.meetings.definition, /two meetings with the same lead count as two/);
  assert.match(FUNNEL.meetings.definition, /never emailed/);
  assert.equal(row(buildReport({ ...NOTHING, outreach: [reach("a")], meetingLeadIds: ["a"] }), "meetings").note, null);
});

test("customers above proposals is explained, not left looking like a mistake", () => {
  const report = buildReport({ ...NOTHING, customerLeadIds: ["a", "b", null], proposals: 1 });
  assert.equal(row(report, "customers").value, 3);
  assert.equal(row(report, "proposals").note, NOTES.proposalsBelowCustomers);
  assert.match(FUNNEL.customers.label, /before proposals were recorded/);
  assert.match(FUNNEL.customers.definition, /can be higher than Proposals sent/);
  assert.equal(row(buildReport({ ...NOTHING, customerLeadIds: ["a"], proposals: 2 }), "proposals").note, null);
});

test("someone who said later and then yes is positive, not later", () => {
  const report = buildReport({ ...NOTHING, outreach: [reach("a", { replies: 2, laterReplies: 1, positiveReplies: 1 })] });
  assert.equal(row(report, "interested").value, 1);
  assert.equal(row(report, "later").text, "0");
});

test("open deals with no values say so instead of $0", () => {
  const report = buildReport({ ...NOTHING, deals: [{ leadId: null, value: 0, stage: "inquiry" }, { leadId: null, value: 0, stage: "negotiation" }] });
  assert.equal(row(report, "pipelineValue").text, NOTES.valuesMissing);
  assert.equal(row(report, "pipelineValue").known, false);
  assert.match(row(report, "pipelineValue").note, /2 of 2 open deals have no value/);
});

test("job titles fall into a few plain roles", () => {
  assert.equal(roleOf("Owner"), ROLES.owner);
  assert.equal(roleOf("Co-Founder & CEO"), ROLES.owner);
  assert.equal(roleOf("General Manager"), ROLES.senior);
  assert.equal(roleOf("Marketing Director"), ROLES.senior);
  assert.equal(roleOf("Head of Events"), ROLES.senior);
  assert.equal(roleOf("Office Manager"), ROLES.manager);
  assert.equal(roleOf("Receptionist"), ROLES.other);
  assert.equal(roleOf("  "), ROLES.none);
  assert.equal(roleOf(null), ROLES.none);
  // "lead" inside another word is not a team lead.
  assert.equal(roleOf("Pleader"), ROLES.other);
});

test("subjects group without their reply prefixes", () => {
  assert.equal(normalizeSubject("RE: Fwd:  A quick   idea "), "A quick idea");
  assert.equal(normalizeSubject("Re:Re: hello"), "hello");
  assert.equal(normalizeSubject(null), "");
  assert.equal(normalizeSubject("Regarding your site"), "Regarding your site");
});

test("results rank by customers and meetings, not by volume", () => {
  const g = (label, extra) => ({ key: label, label, sub: null, emailed: 0, replied: 0, positive: 0, meetings: 0, deals: 0, customers: 0, wonValue: 0, ...extra });
  const ranked = rankGroups([
    g("thousand emails", { emailed: 1000 }),
    g("hundred emails, five meetings", { emailed: 100, meetings: 5 }),
    g("one customer", { emailed: 10, customers: 1 }),
    g("positive replies", { emailed: 50, positive: 4 }),
  ]);
  assert.deepEqual(ranked.map((r) => r.label), ["one customer", "hundred emails, five meetings", "positive replies", "thousand emails"]);
});

test("results by campaign, industry, message and type of prospect", () => {
  const report = buildReport({
    ...NOTHING,
    campaigns: [{ id: "c1", name: "Karting tracks" }],
    leads: [
      lead("a", { segment: "Karting", contactTitle: "Owner" }),
      lead("b", { segment: "karting ", contactTitle: "General Manager" }),
      lead("c", { segment: null, contactTitle: "" }),
      lead("d", { segment: "Marinas", contactTitle: "Owner" }),
      lead("idle", { segment: "Marinas" }),
    ],
    outreach: [
      reach("a", { firstCampaignId: "c1", firstSubject: "A booking idea", replies: 1, positiveReplies: 1 }),
      reach("b", { firstCampaignId: "c1", firstSubject: "Re: a booking idea" }),
      reach("c", { firstCampaignId: "gone", firstSubject: "" }),
      reach("d", { firstSubject: "Hello Marina" }),
    ],
    meetingLeadIds: ["a"],
    deals: [{ leadId: "a", value: 9000, stage: "won" }],
    customerLeadIds: ["a"],
  });
  assert.deepEqual(report.tables.map((t) => t.dimension), DIMENSION_ORDER);

  const byCampaign = table(report, "campaign").rows;
  assert.deepEqual(byCampaign.map((r) => r.label), ["Karting tracks", GROUP_LABELS.deletedCampaign, GROUP_LABELS.noCampaign]);
  assert.deepEqual({ ...byCampaign[0], key: undefined }, { key: undefined, label: "Karting tracks", sub: null, emailed: 2, replied: 1, positive: 1, meetings: 1, deals: 1, customers: 1, wonValue: 9000 });

  const bySegment = table(report, "segment").rows;
  assert.deepEqual(bySegment.map((r) => [r.label, r.emailed]), [["Karting", 2], ["Marinas", 1], [GROUP_LABELS.noSegment, 1]]);

  const byMessage = table(report, "message").rows;
  assert.equal(byMessage[0].label, "A booking idea");
  assert.equal(byMessage[0].sub, "Karting tracks");
  assert.equal(byMessage[0].emailed, 2);
  assert.ok(byMessage.some((r) => r.label === GROUP_LABELS.noSubject));

  const byRole = table(report, "prospect").rows;
  assert.deepEqual(byRole.map((r) => [r.label, r.emailed]), [[ROLES.owner, 2], [ROLES.none, 1], [ROLES.senior, 1]]);
});

test("a long table says how many rows it left out", () => {
  const n = MAX_GROUP_ROWS + 3;
  const leads = Array.from({ length: n }, (_, i) => lead(`l${i}`, { segment: `Segment ${i}` }));
  const report = buildReport({ ...NOTHING, leads, outreach: leads.map((l) => reach(l.id)) });
  assert.equal(table(report, "segment").rows.length, MAX_GROUP_ROWS);
  assert.equal(table(report, "segment").more, 3);
  assert.equal(NOTES.moreRows(3), "3 more rows with fewer results not shown.");
});
