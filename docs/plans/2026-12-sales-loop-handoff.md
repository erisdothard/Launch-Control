# Sales loop: handoff (2026-12-07)

This is where the work on "why do we get replies but no sales" stands, so another session can pick it up.

## The ask (Eris)
- **Engineer a loop.** Find out why outreach gets replies but no sales, using every resource available, and keep iterating until there's a game plan that will actually get sales.
- **Don't guess.** Every claim needs data, a test or a source.
- **Keep answers short and plain.**
- **Never ask Eris for permissions.**

## Done
- **The evidence harness is built:** `tools/leadgen/leadgen/sales_lab.py`, with tests in `tools/leadgen/tests/test_sales_lab.py` (commit d5bdd67).
  - **What it measures:** for every lead that was emailed, how far it got: reply, then positive reply, meeting, deal, won.
  - **How it breaks the numbers down:** by sender, channel, address type, segment, source, first-email length, link, batch size, emails sent, campaign, and month. Each group shows its count and a 95% range.
  - **How to run it:** `uv run python -m leadgen.sales_lab --json data.json`, or set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to read the database directly.
  - **Without a service key** (cloud sessions), sign in as eris@ with the anon key and read through PostgREST. The pattern is to call `sales_lab.load()` with a small client that sends the user token.
  - **Checked against hand-written SQL:** 240 emailed, 5 replied, 127 generic inboxes, HPDE 0 of 39. All match.
- **`.claude/settings.json`:** Eris's allow-list commit had a missing comma, so the file didn't parse. It's fixed on main (bbf3120).

## What the live data says (Dec 7)
- **CRM cold email gets almost nothing back.** 238 leads emailed, 3 replied (1.3%), and **0 positive**. All of it went from maxwell@golaunchcontrol.com.
- **Every real conversation came from Explee.** Explee sent from separate domains (igniteemberhq.com, meetclearvibe.com) and produced Radical Arizona and Raft Tiger: 2 conversations, both positive.
- **The CRM's first emails are long.** 196 of 240 were over 125 words. The Radical Arizona email that got a meeting was about 70 words, made one specific point about their business, asked a direct question, and had no link.
- **Most emails went to shared inboxes.** 127 of 240 went to generic addresses like info@.
- **The pipeline is empty.** 0 deals.
- **Deliverability tests pass, but don't settle it.** mail-tester scored 9.4 (Nov 11) and 10/10 (Dec 7). Test sends landed in the inbox at Eris's own Gmail and Outlook. Those inboxes already know the domain, though, and no seed-inbox test has ever been sent from Max's mailbox.
- **Max's own report.** Leads reply to his personal Gmail (hartmann.motorsports) but never to golaunchcontrol.com. It's in Gmail thread "CRM email delivery" (Nov 10–13). His Nov 13 question was never answered.
- **Earlier advice wasn't followed.** On Nov 11 we advised small daily batches. On Dec 7, 89 follow-ups went out within 2 minutes.

## In progress when this was written
- **A loop is running in Eris's original cloud session.** Its results stay in that session.
  - **What it does:** five agents each test one explanation against real data: deliverability, targeting, pitch, channel/sender, and follow-up/close. A synthesizer writes the plan. An adversarial reviewer scores it against a rubric. Whatever the reviewer finds unbacked gets investigated, and the loop repeats until the score is 8 or more with no unbacked claims, or 4 rounds.
  - **If that session's results aren't available,** rerun the loop: same five hypotheses, same rubric. The full plan is in this file's "Plan" section.

## Plan (approved by Eris)
1. **Split test (the core question).** Max sends the same short email to 20 matched named-owner leads from his Gmail, and to 20 from the CRM, on the same day. That separates the sender from the list and the pitch. Max reports his Gmail reply count, since no tool can see that inbox.
2. **Evidence harness.** Done (above).
3. **Loop to a reviewed game plan.** Running (above). Publish the result as a private artifact page.
4. **Spam placement test from Max's mailbox.** Send to a seed-inbox service such as GlockApps, plus the same email from a fresh secondary domain. Two things block it: the auto-mode classifier denies sending as Max without Eris's explicit OK, and the seed-test account doesn't exist yet.
5. **Make the loop permanent** (code):
   - Add `variant` to `campaign_recipients`, plus an `experiments` table.
   - Have the strategist read `outcomes` and experiments and write structured keep/kill proposals. Right now it only writes free text to `agent_runs`.
   - Turn `MIN_WORDS=90` in `outreach_writer.py` into an experiment arm (short ~70 words vs current).
   - Sync `.claude/agents/outreach-writer.md` with the code. The doc says 90 words max; the code says 90–180.
6. **Sales repos.**
   - Add the marketingskills cold-email skill (MIT) under `.claude/skills/`.
   - Use coldoutboundskills only if its license allows.
   - Sellbird is AGPL: borrow the method (owner name from the business's own site, then verify the email) but don't copy its code.

## Not done / open
- Max's Nov 13 question: "personal" meant his hartmann.motorsports Gmail.
- Radical Arizona is labelled interested and in a meeting, but has no deal row.
- The "Racing Analytics" lead record carries Primal Motorsports' email (a duplicate address).
- Send all still sends everything at once. Max's Nov 25 list asked for spacing.
