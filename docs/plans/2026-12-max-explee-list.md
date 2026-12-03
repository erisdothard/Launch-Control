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

## Phase 3: "Further down the road"

Analytics funnel (qualified leads to revenue, cost per lead), referral and affiliate programs, ads.
