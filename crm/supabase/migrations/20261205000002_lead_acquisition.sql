-- Where a website inquiry came from (Max's list, sections 12 and 13: the one step that needs no
-- billing or tenants). docs/plans/2026-12-max-explee-list.md
--
-- leads.acquisition: the campaign tags on the page the visitor booked from, as the marketing site
-- passed them to /api/inquiry: utm_source, utm_medium, utm_campaign, ref and landing_page. The
-- route validates and caps every value (src/lib/leads/acquisition.ts); the check here only stops
-- anything that is not a small object. Null means the visitor arrived with no tags, or the lead
-- was not a website inquiry. First touch wins: a later inquiry never overwrites it.
--
-- Additive and safe to re-run. Same column in the demo schema.

alter table public.leads add column if not exists acquisition jsonb
  check (acquisition is null or (jsonb_typeof(acquisition) = 'object' and octet_length(acquisition::text) <= 2000));

do $$
begin
  if to_regclass('demo.leads') is not null then
    execute 'alter table demo.leads add column if not exists acquisition jsonb check (acquisition is null or (jsonb_typeof(acquisition) = ''object'' and octet_length(acquisition::text) <= 2000))';
  end if;
end $$;
