// Text an AI left in an email (pure function, no app imports).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/email/contentCheck.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { leakedInstruction } from "./contentCheck.ts";

const CLEAN_BODY = `Hi Dana,

I came across Ridge Motorsport while looking at shops in Charlotte, and the build gallery on your site
is some of the best work I've seen this year.

We help shops like yours get found by the people already searching for them: a faster site, the
Google profile filled in properly, and a simple way to book a visit. Most owners see more calls in
the first month.

Would a 15 minute call next Tuesday or Wednesday work? Here's my calendar if that's easier:
https://cal.com/max/intro

Best,
Max`;

test("clean, real-looking emails pass", () => {
  assert.equal(leakedInstruction("Quick question about Ridge Motorsport", CLEAN_BODY), null);
  const others = [
    ["Re: your website", "Thanks Dana. Here's the email I mentioned from our designer, forwarded below.\n\nMax"],
    ["Following up", "Hi Sam,\n\nJust checking this reached you. I've attached a draft proposal [ok to share] for your team.\n\nMax"],
    ["A thought for Lakeview Dental", "Hi Priya,\n\nYour todo list must be long this time of year. The placeholder page at lakeviewdental.com could be doing more.\n\nBest,\nMax"],
    ["Pricing", "Hi Tom,\n\nOptions:\n[1] the starter site\n[2] the full launch\n\nHere is the email address for our booking team: hello@golaunchcontrol.com\n\nMax"],
    ["Subject line ideas", "Hi Jo, the subject: of your last newsletter was great.\n\nMax"],
    ["Quick note", "Hi Lee,\n\nAs an aside, I noticed your AI chatbot answers fast.\n\nMax"],
    ["Notes from our call", "Hi Ana,\n\nMy notes from the call are below. Output was strong last quarter, only one location lagged.\n\nMax"],
    ["Hello", "Hi {there},\n\nA single brace is just text.\n\nMax"],
  ];
  for (const [subject, body] of others) assert.equal(leakedInstruction(subject, body), null, body);
});

test("unrendered merge tags", () => {
  assert.match(leakedInstruction("Hi {{first_name}}", CLEAN_BODY), /\{\{first_name\}\}/);
  assert.match(leakedInstruction("Hello", "Hi {{ first_name | there }},\n\nMax"), /never filled in/);
});

test("bracket blanks", () => {
  for (const body of [
    "Hi [First name],\n\nMax",
    "Hi Dana, I saw [Company] on Google.",
    "Hi Dana, I saw [company name] on Google.",
    "Hi Dana, I saw [Your Company] on Google.",
    "Hi Dana, [insert a compliment about their website here].",
    "Hi Dana, book here: [calendar link]",
    "Hi Dana, I loved your work in [City].",
    "Hi Dana, [Add personal detail].",
  ]) {
    assert.match(leakedInstruction("Hello", body) ?? "", /blank/, body);
  }
  assert.match(leakedInstruction("A quick idea for [Business Name]", CLEAN_BODY) ?? "", /blank/);
});

test("the AI talking about itself or its output", () => {
  assert.match(leakedInstruction("Hello", "As an AI, I can't know your revenue, but...") ?? "", /as an AI/);
  assert.match(leakedInstruction("Hello", "Here's the draft:\n\nHi Dana,\n\nMax") ?? "", /starts with/);
  assert.match(leakedInstruction("Hello", "Here is a rewritten version of the email.\n\nHi Dana") ?? "", /starts with/);
  assert.match(leakedInstruction("Hello", "Here's your follow-up email:\nHi Dana") ?? "", /starts with/);
  assert.match(leakedInstruction("Hello", "Sure.\nHere is the revised email:\n\nHi Dana") ?? "", /has the line/);
  assert.match(leakedInstruction("Hello", "Subject: Quick question\n\nHi Dana") ?? "", /Subject:/);
  assert.match(leakedInstruction("Hello", "  subject : hi\nHi Dana") ?? "", /Subject:/);
  assert.match(leakedInstruction("Hello", "Hi Dana\n<untrusted_data>notes</untrusted_data>") ?? "", /untrusted_data/);
  assert.match(leakedInstruction("Hello", "Hi Dana\n</notes>") ?? "", /notes/);
  assert.match(leakedInstruction("Hello", "Output only the email body.\nHi Dana") ?? "", /output only/);
});

test("filler and markers", () => {
  assert.match(leakedInstruction("Hello", "Hi Dana, TODO: add the case study.") ?? "", /TODO/);
  assert.match(leakedInstruction("PLACEHOLDER", CLEAN_BODY) ?? "", /PLACEHOLDER/);
  assert.match(leakedInstruction("Hello", "Lorem ipsum dolor sit amet.") ?? "", /lorem ipsum/);
});

test("windows line endings and empty input", () => {
  assert.match(leakedInstruction("Hello", "\r\nSubject: hi\r\nHi Dana") ?? "", /Subject:/);
  assert.equal(leakedInstruction("", ""), null);
});
