// "Is this email really for this person?" Run: node --experimental-strip-types --test src/lib/email/recipientCheck.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { greetedName, mentionsThem, plainName, recipientMixUp, reviewFlags, unsupportedClaims } from "./recipientCheck.ts";

const me = { company: "Summit Karting", firstName: "Mike", fullName: "Mike Reyes", city: "Austin", website: "summitkarting.com" };
const others = [
  { company: "Apex Racing, LLC", firstName: "Dana" },
  { company: "Velocity", firstName: "Sam" },
  { company: "Summit Karting", firstName: "Jo" },
];

test("company names compare without punctuation or suffixes", () => {
  assert.equal(plainName("Apex Racing, LLC"), "apex racing");
  assert.equal(plainName("The O'Neil Co."), "oneil");
});

test("an email that names another company on the list is a mix-up", () => {
  const why = recipientMixUp("Idea for Apex Racing", "Hi Mike,\n\nSaw the Apex Racing site.", me, others);
  assert.equal(why, 'it names "Apex Racing, LLC", but this email is going to Mike at Summit Karting');
});

test("their own company, and a colleague at the same company, are never a mix-up", () => {
  assert.equal(recipientMixUp("Idea for Summit Karting", "Hi Mike,\n\nSummit Karting looks busy.", me, others), null);
});

test("a one-word company name only counts as written, capital and all", () => {
  assert.equal(recipientMixUp("Idea", "Hi Mike,\n\nThis could add velocity to your bookings.", me, others), null);
  assert.match(recipientMixUp("Idea", "Hi Mike,\n\nWe did this for Velocity last year.", me, others), /names "Velocity"/);
});

test("a company the team named in the shared message on purpose is not a mix-up", () => {
  const shared = "Idea for {{company}}\nHi {{first_name}},\n\nWe built the booking flow for Apex Racing.";
  assert.equal(recipientMixUp("Idea for Summit Karting", "Hi Mike,\n\nWe built the booking flow for Apex Racing.", me, others, shared), null);
});

test("one name inside another is the same business, not a mix-up", () => {
  assert.equal(recipientMixUp("Idea", "Hi Mike,\n\nSummit Karting Austin is great.", me, [{ company: "Summit Karting Austin", firstName: "Al" }]), null);
});

test("greeting someone else on the list is a mix-up; a nickname is only a flag", () => {
  assert.equal(greetedName("\n\nHi Dana,\n\nQuick idea."), "Dana");
  assert.equal(greetedName("Hi there,\n\nQuick idea."), "");
  assert.equal(greetedName("Quick idea for you."), "");
  assert.match(recipientMixUp("Idea", "Hi Dana,\n\nQuick idea.", me, others), /greets "Dana", who is someone else on this list; this email is going to Mike at Summit Karting/);
  assert.equal(recipientMixUp("Idea", "Hi Mikey,\n\nQuick idea.", me, others), null);
  assert.equal(recipientMixUp("Idea", "Hi Reyes,\n\nQuick idea.", me, others), null);
});

test("with no contact or company on file the reason still reads", () => {
  const nobody = { company: "", firstName: "", fullName: "" };
  assert.match(recipientMixUp("Idea", "Saw the Apex Racing site.", nobody, others), /going to someone else$/);
});

const research = 'Summit Karting, Austin TX. Indoor karting, 24 karts, open since 2009. {"review_count": 412, "rating": 4.8}';

test("numbers and claims that are in our research pass", () => {
  assert.deepEqual(unsupportedClaims("Idea", "You run 24 karts and have been open since 2009, with a 4.8 star rating.", research), []);
});

test("numbers that are not in our research are flagged", () => {
  const found = unsupportedClaims("Idea", "You could add 40% more bookings, about $5,000 a month, across your 3 locations.", research);
  assert.deepEqual(found, ["$5,000", "40%", "3 locations"]);
});

test("factual claims about them need to be in the research too", () => {
  assert.deepEqual(unsupportedClaims("Idea", "As an award-winning, family-owned track you deserve better.", research), ["award-winning", "family-owned"]);
  assert.deepEqual(unsupportedClaims("Idea", "As a family owned track.", `${research} Family-owned.`), []);
});

test("a number the team wrote in the shared message is their own and not flagged", () => {
  assert.deepEqual(unsupportedClaims("Idea", "Our setup starts at $2,500.", research, "Our setup starts at $2,500."), []);
});

test("mentionsThem looks for their name, company, city or website", () => {
  assert.equal(mentionsThem("Idea", "Hi Mike, quick one.", me), true);
  assert.equal(mentionsThem("Idea", "Saw summitkarting.com today.", me), true);
  assert.equal(mentionsThem("Idea for you", "Hello, we help businesses grow.", me), false);
});

test("review flags are sentences, and none when the email is fine", () => {
  assert.deepEqual(reviewFlags("Idea for Summit Karting", "Hi Mike,\n\nYou run 24 karts in Austin.", me, research), []);
  const flags = reviewFlags("Idea", "Hi Mikey,\n\nWe can add 40% more bookings.", me, research);
  assert.deepEqual(flags, [
    'It greets "Mikey", but the contact on file is Mike.',
    "Nothing in it is specific to them: it doesn't mention their name, company, city or website.",
    'It says "40%", which isn\'t in our research on them. Check it before approving.',
  ]);
});

test("someone who is not a lead has no research to check claims against", () => {
  assert.deepEqual(reviewFlags("Idea for Summit Karting", "Hi Mike,\n\nAdd 40% more bookings.", me, null), []);
});

test("at most four flags", () => {
  const flags = reviewFlags("Idea", "Hi Zed,\n\n10% and 20% and 30% and 40% and 50%.", me, research);
  assert.equal(flags.length, 4);
});
