// The sender's own checks and the cross-queue duplicate rule.
// Run: node --experimental-strip-types --test src/lib/campaigns/sendChecks.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalBlock, bouncePause, isAgentCampaign, isBouncePause, maxLeadsLeft, NOT_APPROVED } from "./sendChecks.ts";
import { queueConflict, queueSkipReason } from "./queueConflict.ts";

// --- approval ---------------------------------------------------------------------------------------

test("an AI batch's email goes only with an approval stamp", () => {
  assert.equal(approvalBlock("agent:outreach-writer", null), NOT_APPROVED);
  assert.equal(approvalBlock("agent:outreach-writer", undefined), NOT_APPROVED);
  assert.equal(approvalBlock("agent:outreach-writer", ""), NOT_APPROVED);
  assert.equal(approvalBlock("agent:outreach-writer", "2026-12-04T15:00:00Z"), null);
});

test("a campaign a person wrote and sent needs no stamp", () => {
  assert.equal(approvalBlock("max@golaunchcontrol.com", null), null);
  assert.equal(approvalBlock(null, null), null);
  assert.equal(isAgentCampaign("agent:anything"), true);
  assert.equal(isAgentCampaign("someone@agent:x"), false);
});

test("the reason is a sentence that says what to do", () => {
  assert.match(NOT_APPROVED, /^Not approved: /);
  assert.match(NOT_APPROVED, /nobody approved it/);
});

// --- bounce rate ------------------------------------------------------------------------------------

test("a campaign pauses when more than 5% of at least ten emails bounced", () => {
  const reason = bouncePause({ sent: 18, bounced: 2, acknowledged: 0 });
  assert.match(reason, /^Too many emails bounced: 2 of 20 \(10%\)/);
  assert.equal(isBouncePause(reason), true);
});

test("too few emails, one bounce, or a low rate never pauses", () => {
  assert.equal(bouncePause({ sent: 7, bounced: 2, acknowledged: 0 }), null); // under ten judged
  assert.equal(bouncePause({ sent: 30, bounced: 1, acknowledged: 0 }), null); // a single typo
  assert.equal(bouncePause({ sent: 98, bounced: 2, acknowledged: 0 }), null); // 2%
  assert.equal(bouncePause({ sent: 38, bounced: 2, acknowledged: 0 }), null); // exactly 5%
});

test("after a person resumes, only new bounces pause it again", () => {
  assert.equal(bouncePause({ sent: 18, bounced: 2, acknowledged: 2 }), null);
  assert.equal(bouncePause({ sent: 18, bounced: 3, acknowledged: 2 }), null);
  assert.match(bouncePause({ sent: 18, bounced: 4, acknowledged: 2 }), /4 of 22/);
});

test("a provider's error text is not mistaken for the bounce pause", () => {
  assert.equal(isBouncePause("550 5.7.1 blocked"), false);
  assert.equal(isBouncePause(null), false);
});

// --- maximum number of leads -------------------------------------------------------------------------

test("a campaign's own cap holds first emails once it is reached", () => {
  assert.equal(maxLeadsLeft(50, 20), 30);
  assert.equal(maxLeadsLeft(50, 50), 0);
  assert.equal(maxLeadsLeft(50, 70), 0);
});

test("no cap, or a nonsense cap, never limits", () => {
  for (const cap of [null, undefined, 0, -3, 2.5]) assert.equal(maxLeadsLeft(cap, 999), Infinity);
});

// --- one email at a time ------------------------------------------------------------------------------

const row = (over = {}) => ({
  recipientId: "other",
  campaignId: "c-other",
  campaignName: "Autumn batch",
  campaignStatus: "sending",
  campaignStartedAt: "2026-12-01T14:00:00Z",
  campaignCreatedAt: "2026-12-01T13:00:00Z",
  status: "pending",
  sentAt: null,
  repliedAt: null,
  step: 1,
  followUps: 0,
  createdAt: "2026-12-01T13:00:00Z",
  ...over,
});
const me = (over = {}) => ({ recipientId: "me", campaignId: "c-mine", campaignStartedAt: "2026-12-03T14:00:00Z", campaignCreatedAt: "2026-12-03T13:00:00Z", createdAt: "2026-12-03T13:00:00Z", ...over });

test("nothing else waiting means no conflict", () => {
  assert.equal(queueConflict(me(), []), null);
  assert.equal(queueConflict(me(), [row({ recipientId: "me" })]), null); // its own row
  assert.equal(queueConflict(me(), [row({ status: "skipped" }), row({ status: "failed" }), row({ status: "cancelled" })]), null);
});

test("a queued email in a campaign that started first wins; the later one waits", () => {
  assert.equal(queueConflict(me(), [row()]), 'Already queued in the campaign "Autumn batch"');
  // Seen from the other side, the same pair is no conflict: exactly one of the two goes.
  const first = { recipientId: "other", campaignId: "c-other", campaignStartedAt: "2026-12-01T14:00:00Z", campaignCreatedAt: "2026-12-01T13:00:00Z", createdAt: "2026-12-01T13:00:00Z" };
  const later = row({ recipientId: "me", campaignId: "c-mine", campaignStartedAt: "2026-12-03T14:00:00Z", campaignCreatedAt: "2026-12-03T13:00:00Z", createdAt: "2026-12-03T13:00:00Z" });
  assert.equal(queueConflict(first, [later]), null);
});

test("a campaign that has started beats one that hasn't, whatever their ages", () => {
  const notStarted = me({ campaignStartedAt: null, campaignCreatedAt: "2026-11-01T00:00:00Z", createdAt: "2026-11-01T00:00:00Z" });
  assert.match(queueConflict(notStarted, [row()]), /Already queued/);
});

test("a paused or scheduled campaign still holds its place in the queue", () => {
  assert.match(queueConflict(me(), [row({ campaignStatus: "paused" })]), /Already queued/);
  // Two campaigns that haven't started: the older campaign goes first.
  assert.match(queueConflict(me({ campaignStartedAt: null }), [row({ campaignStatus: "scheduled", campaignStartedAt: null })]), /Already queued/);
  // One that hasn't started yet gives way to one that is already sending, not the other way round.
  assert.equal(queueConflict(me(), [row({ campaignStatus: "scheduled", campaignStartedAt: null })]), null);
});

test("someone not saved yet gives way to anything already queued", () => {
  const later = row({ campaignStartedAt: "2027-01-01T00:00:00Z", campaignCreatedAt: "2027-01-01T00:00:00Z", createdAt: "2027-01-01T00:00:00Z" });
  assert.match(queueConflict({ recipientId: null, campaignId: null }, [later]), /Already queued/);
});

test("an unanswered campaign email with a follow-up still to come is a conflict", () => {
  const waiting = row({ status: "sent", sentAt: "2026-12-01T15:00:00Z", followUps: 2, step: 1, campaignStatus: "sent" });
  assert.match(queueConflict(me(), [waiting]), /unanswered email from the campaign "Autumn batch", and its follow-up is still to come/);
  assert.equal(queueConflict(me(), [{ ...waiting, repliedAt: "2026-12-02T10:00:00Z" }]), null); // they answered
  assert.equal(queueConflict(me(), [{ ...waiting, step: 3 }]), null); // its follow-ups are done
  assert.equal(queueConflict(me(), [{ ...waiting, followUps: 0 }]), null); // it sends no follow-ups
  assert.equal(queueConflict(me(), [{ ...waiting, campaignStatus: "cancelled" }]), null);
  assert.equal(queueConflict(me(), [{ ...waiting, campaignId: "c-mine" }]), null); // this campaign's own follow-up
});

test("a draft batch only counts where a person is still choosing", () => {
  const draft = row({ campaignStatus: "draft", campaignStartedAt: null });
  assert.equal(queueConflict(me(), [draft]), null); // the sender: a draft isn't queued
  assert.equal(queueConflict(me(), [draft], { includeDrafts: true }), 'Also in the draft "Autumn batch", waiting for approval');
});

test("a draft waiting in the Inbox is a conflict", () => {
  assert.equal(queueConflict(me(), [], { inboxDraft: true }), "A draft to them is already waiting in the Inbox");
});

test("the same address twice on one list: the later copy waits", () => {
  const twin = row({ campaignId: "c-mine", campaignStartedAt: "2026-12-03T14:00:00Z", campaignCreatedAt: "2026-12-03T13:00:00Z", createdAt: "2026-12-03T12:00:00Z" });
  assert.equal(queueConflict(me(), [twin]), "On this list twice: the other copy goes");
});

test("the stored reason reads as one sentence", () => {
  assert.equal(queueSkipReason('Already queued in the campaign "Autumn batch"'), 'One email at a time: already queued in the campaign "Autumn batch".');
  assert.equal(queueConflict(me(), [row({ campaignName: "  " })]), "Already queued in another campaign");
});
