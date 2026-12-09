-- Build proposal: Max presses "Build proposal" on a lead, gives the company's website (or social links
-- and a written brief), and the worker builds two pages on a private link:
--   /p/<token>           a redone website concept for that company, in Launch Control's design system
--   /p/<token>/proposal  a one-page proposal: what's weak today, the new site, the CRM set up their way
--
-- * proposals: one row per build. The CRM inserts it 'queued' (crm/.../leads/[id]/proposalActions.ts);
--   the worker (tools/leadgen/leadgen/proposal/) claims it with claim_proposal() and moves it through
--   capturing -> building -> reviewing -> ready (or failed), writing `stage` as it goes.
--     token             the unguessable part of the public link (32 random bytes, base64url). Stored as
--                       given because the CRM shows the link to copy.
--     captured          what the capture step found: pages read, screenshots, logo, colours, images
--     site_content      the concept site, validated against crm/src/lib/proposals/schema.ts
--     proposal_content  the one-page proposal, same file; Max edits its text in the CRM
--     review_score      the vision reviewer's last score out of 10; review_history holds every round
--     approved_at       set when Max approves; nothing is ever sent by the system
-- * claim_proposal(): the worker's atomic claim, service role only.
-- * Storage bucket proposal-assets: screenshots and the client's images, public by unguessable path
--   (<proposal id>/<random>.png) because the concept page shows them to whoever holds the link.
--   Only the service role writes it.
--
-- Additive only. The demo schema gets the same table (no foreign keys, as in 20261208000003); the
-- demo has no service key, so its /p pages answer 404 and nothing is ever built there.

create table if not exists public.proposals (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads (id) on delete cascade,
  input_url text check (input_url is null or char_length(input_url) <= 500),
  input_links text[] not null default '{}' check (cardinality(input_links) <= 12),
  input_brief text check (input_brief is null or char_length(input_brief) <= 20000),
  status text not null default 'queued'
    check (status in ('queued', 'capturing', 'building', 'reviewing', 'ready', 'failed')),
  stage text check (stage is null or char_length(stage) <= 200),
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{43}$'),
  captured jsonb not null default '{}'::jsonb check (jsonb_typeof(captured) = 'object'),
  site_content jsonb check (site_content is null or jsonb_typeof(site_content) = 'object'),
  proposal_content jsonb check (proposal_content is null or jsonb_typeof(proposal_content) = 'object'),
  review_score numeric(3, 1) check (review_score is null or review_score between 0 and 10),
  review_notes text check (review_notes is null or char_length(review_notes) <= 8000),
  review_history jsonb not null default '[]'::jsonb check (jsonb_typeof(review_history) = 'array'),
  rounds integer not null default 0 check (rounds between 0 and 10),
  error text check (error is null or char_length(error) <= 2000),
  requested_by text,
  claimed_at timestamptz,
  approved_at timestamptz,
  approved_by text,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint proposals_has_input check (input_url is not null or input_brief is not null or cardinality(input_links) > 0)
);

create index if not exists proposals_lead on public.proposals (lead_id, created_at desc);
create index if not exists proposals_queued on public.proposals (created_at) where status = 'queued';

alter table public.proposals enable row level security;
drop policy if exists "crm team full access" on public.proposals;
create policy "crm team full access" on public.proposals for all to authenticated
  using ((select public.is_crm_user())) with check ((select public.is_crm_user()));

-- The worker's atomic claim: oldest queued build -> capturing. Service role only.
create or replace function public.claim_proposal()
returns setof public.proposals
language sql
security definer
set search_path = ''
as $$
  update public.proposals
  set status = 'capturing', claimed_at = now(), stage = 'starting', updated_at = now()
  where id = (
    select id from public.proposals
    where status = 'queued'
    order by created_at
    limit 1
    for update skip locked
  )
  returning *;
$$;

revoke all on function public.claim_proposal() from public, anon, authenticated;
grant execute on function public.claim_proposal() to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('proposal-assets', 'proposal-assets', true, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Demo schema copy ----------------------------------------------------------------------------------

do $$
begin
  if to_regnamespace('demo') is null then
    return;
  end if;
  if to_regclass('demo.proposals') is null then
    execute 'create table demo.proposals (like public.proposals including all)';
    execute 'alter table demo.proposals enable row level security';
    execute 'create policy "crm team full access" on demo.proposals for all to authenticated using ((select demo.is_crm_user())) with check ((select demo.is_crm_user()))';
    execute 'grant select, insert, update, delete on demo.proposals to authenticated';
  end if;
end $$;
