-- Phase 0 of Max's Nov 25 list, section 5: sending limits become settings instead of code.
--
-- * email_accounts.daily_cap: the most campaign email (first emails plus campaign follow-ups) one
--   sending address may send in a team day. It was the env var CAMPAIGN_MAILBOX_DAILY_CAP with a
--   default of 40; every address starts at 40, so nothing changes until someone edits it.
-- * email_accounts.ramp_*: an optional gradual increase. OFF unless all four are set: the day's
--   limit then starts at ramp_start on ramp_started_on and grows by ramp_step every ramp_every_days
--   days, never past daily_cap.
-- * automation_settings.send_window_start_hour / send_window_end_hour: the weekday hours campaign
--   email goes out, team time. They were hard-coded 8 to 17; the defaults are the same.
-- * automation_settings.mailbox_sync_lookback_days: how far back a newly connected mailbox is read.
--   It was hard-coded 30 days and stays 30; reading further back needs Max's okay.
--
-- No behaviour change on its own: every default is today's value.

alter table public.email_accounts add column if not exists daily_cap integer not null default 40
  check (daily_cap between 1 and 2000);
alter table public.email_accounts add column if not exists ramp_start integer
  check (ramp_start is null or ramp_start between 1 and 2000);
alter table public.email_accounts add column if not exists ramp_step integer
  check (ramp_step is null or ramp_step between 1 and 500);
alter table public.email_accounts add column if not exists ramp_every_days integer
  check (ramp_every_days is null or ramp_every_days between 1 and 90);
alter table public.email_accounts add column if not exists ramp_started_on date;

alter table public.automation_settings add column if not exists send_window_start_hour integer not null default 8
  check (send_window_start_hour between 0 and 23);
alter table public.automation_settings add column if not exists send_window_end_hour integer not null default 17
  check (send_window_end_hour between 1 and 24);
alter table public.automation_settings add column if not exists mailbox_sync_lookback_days integer not null default 30
  check (mailbox_sync_lookback_days between 1 and 365);

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'automation_settings_send_window_order') then
    alter table public.automation_settings add constraint automation_settings_send_window_order
      check (send_window_end_hour > send_window_start_hour);
  end if;
end $$;

-- Demo schema copies ------------------------------------------------------------------------------

do $$
begin
  if to_regclass('demo.email_accounts') is not null then
    execute 'alter table demo.email_accounts add column if not exists daily_cap integer not null default 40 check (daily_cap between 1 and 2000)';
    execute 'alter table demo.email_accounts add column if not exists ramp_start integer check (ramp_start is null or ramp_start between 1 and 2000)';
    execute 'alter table demo.email_accounts add column if not exists ramp_step integer check (ramp_step is null or ramp_step between 1 and 500)';
    execute 'alter table demo.email_accounts add column if not exists ramp_every_days integer check (ramp_every_days is null or ramp_every_days between 1 and 90)';
    execute 'alter table demo.email_accounts add column if not exists ramp_started_on date';
  end if;
  if to_regclass('demo.automation_settings') is not null then
    execute 'alter table demo.automation_settings add column if not exists send_window_start_hour integer not null default 8 check (send_window_start_hour between 0 and 23)';
    execute 'alter table demo.automation_settings add column if not exists send_window_end_hour integer not null default 17 check (send_window_end_hour between 1 and 24)';
    execute 'alter table demo.automation_settings add column if not exists mailbox_sync_lookback_days integer not null default 30 check (mailbox_sync_lookback_days between 1 and 365)';
  end if;
end $$;
