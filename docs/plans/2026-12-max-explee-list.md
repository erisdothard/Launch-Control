# Max's Explee list: build plan (2026-12-03)

Source: Max's email "Launch Control – Explee takeaways, CRM improvements & next steps" (Nov 25,
resent Dec 3). Audit of the code against it: every item had a working base, most were missing
the parts Max asked for. This plan finishes them in the order that unblocks Max fastest.

## Principles

- One choke point for "may we email this person": `send_block_reason()` in Postgres, called by
  `findOptOut` inside `sendEmail` (every send path) and by the worker before it drafts. Max: "enforced
  at the database level, rather than relying on the AI to remember instructions".
- Additive schema only; the live worker and CRM keep working before the new code deploys.
- Every new table has a demo-schema copy so the client demo keeps working.

## Phase 1: Max's "Immediate" list (this branch)

| # | Work | Where |
|---|---|---|
| 1 | Schema: `suppression_list` (email / domain / company; do_not_contact / existing_relationship / contacted_before), `send_block_reason()`, trigger that skips queued emails when a suppression is added, `campaign_recipients.approved_at` / `redraft_requested_at` / `redraft_note` (edit clears approval in a trigger), `automation_settings.agent_batches_per_day` | `crm/supabase/migrations/20261203000001_explee_list.sql` |
| 2 | Send gate: `findOptOut` calls `send_block_reason`; first emails pass `cold`, which also blocks existing relationships, contacted-before entries and companies we're already talking to; body check for leaked instructions | `lib/email/optOut.ts`, `send.ts`, send-campaigns route |
| 3 | Suppression list screen: CSV upload (company / domain / email columns, free-mail domains never become domain rules), manual add/remove, category per entry, counts. Block also writes here | new `admin/suppression`, `lib/store/suppression.ts`, `blocked.ts` |
| 4 | Review page: autosave each email, unsaved-changes guard, approve one / approve all / select, "Send N approved" (unapproved stay as a new draft batch), "Rewrite selected" with an optional note, "Not a fit" to reject a lead; same for the AI assistant's MCP tools | `components/compose/ReviewList.tsx`, campaigns actions + store, `api/mcp` |
| 5 | Paused campaigns: edit daily limit, pace, follow-up steps, sending account while paused; show why it paused; on resume re-check every queued email | `CampaignControls.tsx`, campaign page, store |
| 6 | Worker: up to `agent_batches_per_day` batches waiting at once (default 3), redraft rows marked for rewrite, check `send_block_reason` before drafting, first emails follow the team's writing style and Max's service list | `tools/leadgen/leadgen/outreach_writer.py` (+ tests) |
| 7 | Composer warns when a recipient's company is already in the pipeline | `components/compose/audience.ts` |

## Phase 2: "Next"

- Reply classification (interested, info, pricing, objection, referral, later, not interested,
  unsubscribe, auto-reply) on every inbound reply; interested replies create a deal and a next step.
- Training section in Settings: good/bad examples, objection answers, ideal customer, banned phrases,
  "remember this correction" from the review page note. Built as its own page, /admin/training
  (migration 20261204000002_training.sql, `lib/store/training.ts`, `tools/leadgen/leadgen/training.py`):
  the first-email writer and the reply/follow-up drafter read it before every email.
- Plain-English lead gen instructions and learning from rejected leads.
- Lead Gen page as a stage pipeline with rejection reasons.
- Sidebar Main / Setup split (Max wants to talk first), resizable panels.

## Phase 0: close the send-path gaps (sections 2, 3, 5, 8, 9; migrations 20261205000010 to 14)

Built on a branch, not applied. What changed, by where it lives:

- **The database gate** (`send_block_reason`, now with the campaign as a fourth argument): a cold
  email is also stopped by mail already exchanged with the address or its company domain in the
  connected mailbox and not on a lead (they wrote: existing relationship; only we wrote: contacted
  before), and by the campaign's own leave-out list (`campaign_suppressions`).
  `lead_gen_prior_contact` sees the same mailbox history.
- **The sender** (`api/automation/send-campaigns`), independent of whatever wrote the email: an
  email on an AI batch needs a person's approval stamp; one address never has two unanswered emails
  waiting across campaigns and Inbox drafts (`lib/campaigns/queueConflict.ts`); an email that names
  another company or greets another person on the same list is not sent
  (`lib/email/recipientCheck.ts`); a campaign pauses on its bounce rate and holds at its own
  maximum number of people (`lib/campaigns/sendChecks.ts`). Every skip stores a plain sentence.
- **Limits as settings**: each address's daily limit and optional gradual increase
  (`email_accounts.daily_cap`, `ramp_*`; `lib/email/mailboxCap.ts`), the sending hours and the
  mailbox sync lookback (`automation_settings`). Defaults are the old hard-coded values (40 a day,
  8 to 5 Eastern on weekdays, 30 days). `CAMPAIGN_MAILBOX_DAILY_CAP` is no longer read.
- **Visible to everyone**: a banner on every page when outgoing email is stopped or the domain's
  SPF, DKIM or DMARC fail (`components/admin/SendingBanner.tsx`); the detail, bounce and
  unsubscribe counts and the note that Microsoft 365 reports no complaints are in Settings,
  Autopilot. Clearing a stop stays with the owner in Ops.
- **Review flags, not blocks**: a number or claim that is not in our research on the lead, a
  greeting that doesn't match the contact, an email with nothing specific to them. Shown on the
  review page; a person decides.
- **Campaigns**: maximum number of people, instructions for the AI on a batch it wrote, the
  leave-out list, and the expected send time of each queued email (an estimate from the sender's
  own arithmetic; the page says what moves it).
- **Referrals**: a reply labelled "referral" adds the person it names as a lead linked to the
  original (`create_referral_lead`), from the worker's classifier or, when a person picks the label,
  from the one other address in the reply.
- **New Campaign page**: everything on it, per-recipient edits included, is kept in the browser as it
  is written and brought back after a reload (`lib/campaigns/wizardDraft.ts`).
- Still off, waiting on Max: the visible unsubscribe footer (its wording is now the single constant
  `UNSUBSCRIBE_FOOTER_WORDING`) and the postal-address halt.

## Phase 3: "Further down the road"

Analytics funnel (qualified leads to revenue, cost per lead), referral and affiliate programs, ads.
