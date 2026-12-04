-- Phase 0 of Max's Nov 25 list, sections 3 and 5: more of a campaign is a setting.
--
-- * email_campaigns.max_leads: the most people this campaign emails. Once that many first emails are
--   out the sender holds the rest (nothing is dropped; raise the number to let them go). Null: no cap.
-- * email_campaigns.agent_note: the team's instructions and what is being offered, for a batch the AI
--   wrote. The Outreach Writer reads it when it rewrites an email on that batch.
-- * email_campaigns.bounces_acknowledged: how many bounced addresses a person has already seen on
--   this campaign (set when they resume it), so the sender's bounce-rate pause only fires again on
--   new bounces.
-- * automation_settings.agent_batch_max_leads / agent_batch_note: the same two things as defaults for
--   the next batches the Outreach Writer drafts. 20 a batch is what it drafts today.
--
-- No behaviour change on its own: max_leads and the notes start empty, the batch size stays 20.

alter table public.email_campaigns add column if not exists max_leads integer
  check (max_leads is null or max_leads between 1 and 5000);
alter table public.email_campaigns add column if not exists agent_note text
  check (agent_note is null or char_length(agent_note) <= 2000);
alter table public.email_campaigns add column if not exists bounces_acknowledged integer not null default 0
  check (bounces_acknowledged >= 0);

alter table public.automation_settings add column if not exists agent_batch_max_leads integer not null default 20
  check (agent_batch_max_leads between 1 and 50);
alter table public.automation_settings add column if not exists agent_batch_note text not null default ''
  check (char_length(agent_batch_note) <= 2000);

-- Demo schema copies ------------------------------------------------------------------------------

do $$
begin
  if to_regclass('demo.email_campaigns') is not null then
    execute 'alter table demo.email_campaigns add column if not exists max_leads integer check (max_leads is null or max_leads between 1 and 5000)';
    execute 'alter table demo.email_campaigns add column if not exists agent_note text check (agent_note is null or char_length(agent_note) <= 2000)';
    execute 'alter table demo.email_campaigns add column if not exists bounces_acknowledged integer not null default 0 check (bounces_acknowledged >= 0)';
  end if;
  if to_regclass('demo.automation_settings') is not null then
    execute 'alter table demo.automation_settings add column if not exists agent_batch_max_leads integer not null default 20 check (agent_batch_max_leads between 1 and 50)';
    execute 'alter table demo.automation_settings add column if not exists agent_batch_note text not null default '''' check (char_length(agent_batch_note) <= 2000)';
  end if;
end $$;
