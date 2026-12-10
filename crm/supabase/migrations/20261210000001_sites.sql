-- Sites: one list of every site built for a company, with the link Max sends.
--
-- Two kinds of site end up in that list (crm/src/app/(admin)/admin/sites):
--   * generator builds: the newest ready row per lead in public.proposals, at /p/<token>
--   * hand-built sites: static pages hosted elsewhere, registered here and served through this CRM
--     at /s/<slug>, so the link a company receives is a Launch Control address.
--
-- * sites: one row per hand-built site.
--     slug        the public address part, /s/<slug>; lower-case letters, digits and dashes
--     company     the company it was built for, as shown in the list
--     source_url  where the files are hosted: one folder on the one allowed host. The route checks
--                 its own allow list again on every request (crm/src/lib/sites/sites.ts)
--     lead_id     the lead it belongs to, when the company is in the CRM
--   Nothing is ever sent by the system: Max copies the link into his own email.
--
-- Additive only. The demo schema gets the same table without foreign keys.

create table if not exists public.sites (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  company text not null check (char_length(company) between 1 and 200),
  source_url text not null check (source_url ~ '^https://preview\.syntraai\.tech/[a-z0-9]+(-[a-z0-9]+)*/$' and char_length(source_url) <= 500),
  lead_id uuid references public.leads (id) on delete set null,
  note text check (note is null or char_length(note) <= 1000),
  created_by text,
  created_at timestamptz not null default now()
);

create index if not exists sites_created on public.sites (created_at desc);

alter table public.sites enable row level security;
drop policy if exists "crm team full access" on public.sites;
create policy "crm team full access" on public.sites for all to authenticated
  using ((select public.is_crm_user())) with check ((select public.is_crm_user()));

do $$
begin
  if to_regnamespace('demo') is null then
    return;
  end if;
  if to_regclass('demo.sites') is null then
    execute 'create table demo.sites (like public.sites including all)';
    execute 'alter table demo.sites enable row level security';
    execute 'create policy "crm team full access" on demo.sites for all to authenticated using ((select demo.is_crm_user())) with check ((select demo.is_crm_user()))';
    execute 'grant select, insert, update, delete on demo.sites to authenticated';
  end if;
end $$;
