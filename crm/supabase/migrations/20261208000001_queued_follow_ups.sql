-- "Send all" on the Follow-ups page queues hand-written follow-ups instead of sending them on the
-- spot (Dec 7: 89 went out in two minutes from one address). The follow-up sender
-- (api/automation/send-follow-ups) sends queued ones on each worker pass, spread across the sending
-- hours and within the sending address's own daily limit.
alter table public.email_drafts add column if not exists queued_at timestamptz;
alter table public.email_drafts add column if not exists queued_by text;

do $$
begin
  if to_regclass('demo.email_drafts') is not null then
    alter table demo.email_drafts add column if not exists queued_at timestamptz;
    alter table demo.email_drafts add column if not exists queued_by text;
  end if;
end $$;

create index if not exists email_drafts_queued_idx
  on public.email_drafts (queued_at) where status = 'pending' and queued_at is not null;
