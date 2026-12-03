-- Several agent batches may wait for review at once (automation_settings.agent_batches_per_day).
-- The unique index from 20261028000003 allowed only one agent draft campaign; the worker now counts
-- waiting and same-day batches itself (tools/leadgen/leadgen/outreach_writer.py), and the review
-- page's "send approved" keeps the unapproved emails as a second draft.
drop index if exists public.email_campaigns_one_agent_draft;
