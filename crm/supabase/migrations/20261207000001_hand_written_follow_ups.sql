-- Follow-ups Max writes himself on the Leads page (Dec 6): one per lead, saved as he types and sent
-- together with "Send all". written_by marks a draft as a person's own, so automatic follow-up
-- sending (api/automation/send-follow-ups) never sends it on its own.
alter table public.email_drafts add column if not exists written_by text;

do $$
begin
  if to_regclass('demo.email_drafts') is not null then
    alter table demo.email_drafts add column if not exists written_by text;
  end if;
end $$;

-- At most one hand-written follow-up waiting per lead, so two tabs can't make two.
create unique index if not exists email_drafts_written_once
  on public.email_drafts (lead_id) where status = 'pending' and written_by is not null;
