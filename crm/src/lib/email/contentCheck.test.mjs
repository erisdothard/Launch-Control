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
  assert.match(leakedInstruction("Hello", "As an AI, I can't know your revenue, but...") ?? "", /AI talking about itself \("As an AI, I"\)/);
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

// Review fix, 2026-12-04: /\bas an AI\b/ refused any email that said "as an AI consultancy", a
// person's own Inbox reply included. Each sentence below is one a person selling to businesses
// writes; every one of them must go out.
test("ordinary sales sentences that mention AI, drafts or output are not refused", () => {
  const good = [
    ["Quick intro", "Hi Dana,\n\nAs an AI consultancy, we build the systems that answer your leads while the shop is busy.\n\nBest,\nMax"],
    ["Quick intro", "Hi Dana,\n\nWe started as an AI company and now build whole launches: site, CRM and follow-up.\n\nMax"],
    ["About us", "Hi Sam,\n\nI'm an AI consultant based in Nashville, and I work with shops like yours.\n\nEris"],
    ["How it works", "Hi Sam,\n\nThink of it as an AI assistant for your front desk: it answers, books and hands off to you.\n\nMax"],
    ["Fair question", "Hi Priya,\n\nI can't promise a number as an AI vendor would, but I can show you what two shops saw.\n\nMax"],
    ["Re: who writes these", "Hi Tom,\n\nGood question. I am an AI skeptic myself, which is why a person reads every email before it goes.\n\nMax"],
    ["Re: pricing", "Hi Dana,\n\nHere's the revised pricing:\n\n- Starter: $2,500\n- Full launch: $10,000\n\nMax"],
    ["Re: proposal", "Hi Dana,\n\nHere's the draft:\nhttps://golaunchcontrol.com/p/ridge\n\nTell me what you'd change.\n\nMax"],
    ["Here's the draft proposal", "Hi Dana,\n\nAttached, as promised.\n\nMax"],
    ["Following up", "Here's the follow-up I promised, Dana. The two case studies are attached.\n\nMax"],
    ["Re: agreement", "Here's a draft of the agreement for your review. Nothing in it is final.\n\nMax"],
    ["Re: intro", "Here's the email I mentioned:\n\n> From: Jo at Lakeview\n> Happy to talk next week.\n\nMax"],
    ["Reporting", "Hi Ana,\n\nWe measure output only at month end, so the first report lands in January.\n\nMax"],
    ["Book a time", "Hi Lee,\n\nPick a slot here: https://cal.com/max/intro [Add to calendar]\n\nMax"],
    ["Re: the list", "Hi Lee,\n\nThe three steps are below.\n[1] audit\n[2] build\n[3] launch\n\nMax"],
  ];
  for (const [subject, body] of good) assert.equal(leakedInstruction(subject, body), null, `${subject} / ${body}`);
});

test("the model speaking as itself is still refused, however it phrases it", () => {
  const leaked = [
    "As an AI language model, I can't access their website.",
    "Hi Dana,\n\nAs an AI assistant, I don't have access to your calendar.",
    "As an AI I cannot verify that claim.",
    "As a large language model, I do not have personal experience with karting.",
    "I'm an AI, so I can't call you, but I can email.",
    "I am just an AI language model and may be wrong about your hours.",
    "I’m an AI assistant created to help write outreach emails.",
    "Note: I am an AI.",
    "I can't browse the web as an AI.",
    "I don't have personal opinions as an AI assistant, but here is a neutral version.",
    "I am a language model, so please check the details below.",
    "I was trained by a research lab and can't confirm today's prices.",
  ];
  for (const body of leaked) assert.match(leakedInstruction("Hello", body) ?? "", /AI talking about itself/, body);
  assert.match(leakedInstruction("As an AI language model I wrote this", CLEAN_BODY) ?? "", /AI talking about itself/);
});

test("the model introducing its own output is still refused", () => {
  for (const body of [
    "Here's the draft",
    "Here's the revised email.\n\nI came across Ridge Motorsport while looking at shops in Charlotte.",
    "Here's a rewritten email for Dana:\n\nI came across Ridge Motorsport.",
    "Here is your follow-up email for Ridge Motorsport:\n\nJust checking this reached you.",
    "Here's the email I mentioned earlier.\n\nHi Dana,\n\nI came across Ridge Motorsport.",
  ]) {
    assert.match(leakedInstruction("Hello", body) ?? "", /starts with/, body);
  }
  assert.match(leakedInstruction("Hello", "Certainly!\n\nHere's a shorter follow-up:\n\nHi Dana,\n\nMax") ?? "", /has the line/);
  assert.match(leakedInstruction("Hello", "Done.\nHere is the email.\nSubject: Quick question\n\nHi Dana") ?? "", /has the line/);
  assert.match(leakedInstruction("Here's the rewritten email:", CLEAN_BODY) ?? "", /starts with/);
  assert.match(leakedInstruction("Hello", "Hi Dana,\n\nOutput only the email body, no preamble.") ?? "", /output only/);
  assert.match(leakedInstruction("Hello", "Hi Dana, [add a line about their new location]") ?? "", /blank/);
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
