-- Lead gen that understands the brief (Max's "Next" list, section 1). docs/plans/2026-12-max-explee-list.md
--
-- * lead_gen_runs.brief: what the team asked for in plain English ("Find 50 independently owned
--   American racing teams that offer arrive-and-drive ..."). lead_gen_runs.criteria: the worker's
--   reading of it (search keywords, states, proposed segments with a fit score, who to exclude, the
--   reasoning), written back so the Lead Gen page can show what the AI understood.
-- * leads.fit_score / fit_segment / why_lead / qualification: the qualifier's verdict on a kept lead
--   (size and maturity, business model, what they sell, likely needs, too big or too small, whether
--   the contact decides, prior correspondence) and the one line on why it is worth contacting.
-- * leads.reject_reason: the optional words a person adds when they close a lead as "Not a fit".
--   The worker feeds the recent ones back to the qualifier as "don't pick leads like these".
-- * lead_gen_candidates: every business a run judged, kept or rejected, with the plain-English
--   reason, so the page can say how many were found, how many were rejected and why.
-- * lead_gen_prior_contact(): the worker's "have we dealt with this company before" check for a
--   business that is not a lead yet (send_block_reason needs an address or a lead; this also checks
--   the suppression list's domain and company entries and other leads at the same company).
--
-- Purely additive: the live worker and CRM keep working before the new code deploys.

alter table public.lead_gen_runs add column if not exists brief text
  check (brief is null or char_length(brief) <= 4000);
alter table public.lead_gen_runs add column if not exists criteria jsonb;

alter table public.leads add column if not exists fit_score integer
  check (fit_score is null or fit_score between 0 and 100);
alter table public.leads add column if not exists fit_segment text
  check (fit_segment is null or char_length(fit_segment) <= 120);
alter table public.leads add column if not exists why_lead text
  check (why_lead is null or char_length(why_lead) <= 600);
alter table public.leads add column if not exists qualification jsonb;
alter table public.leads add column if not exists reject_reason text
  check (reject_reason is null or char_length(reject_reason) <= 500);

create index if not exists leads_not_a_fit_idx on public.leads (status_changed_at desc)
  where status = 'lost' and status_reason = 'Not a fit';

create table if not exists public.lead_gen_candidates (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references public.lead_gen_runs (id) on delete cascade,
  lead_id uuid references public.leads (id) on delete set null,
  business_name text not null check (char_length(business_name) <= 300),
  domain text,
  city text,
  state text,
  verdict text not null check (verdict in ('qualified', 'rejected')),
  -- Where the call was made: search (rules on the listing), website, scoring, qualifying,
  -- prior_contact, contact (no way to reach them).
  decided_at_stage text not null default 'qualifying',
  fit_score integer check (fit_score is null or fit_score between 0 and 100),
  segment text,
  why text check (why is null or char_length(why) <= 600),
  rejection_reason text check (rejection_reason is null or char_length(rejection_reason) <= 600),
  qualification jsonb,
  created_at timestamptz not null default now()
);

create index if not exists lead_gen_candidates_run_idx on public.lead_gen_candidates (run_id, verdict);
create index if not exists lead_gen_candidates_created_idx on public.lead_gen_candidates (created_at desc);

alter table public.lead_gen_candidates enable row level security;
drop policy if exists "crm team read" on public.lead_gen_candidates;
create policy "crm team read" on public.lead_gen_candidates for select to authenticated
  using ((select public.is_crm_user()));
grant select on public.lead_gen_candidates to authenticated;

-- Prior correspondence -------------------------------------------------------------------------------

create or replace function public.lead_gen_prior_contact(
  p_email text, p_domain text, p_company text, p_include_crm boolean default true)
 returns text
 language plpgsql
 stable
 set search_path to ''
as $function$
declare
  v_reason text;
  v_domain text := public.norm_domain(p_domain);
  v_company text := public.norm_company(p_company);
  v_category text;
  v_label text;
  v_status text;
  v_status_reason text;
  v_dnc boolean;
  v_contacted timestamptz;
begin
  if coalesce(btrim(p_email), '') <> '' then
    select b.reason into v_reason from public.send_block_reason(array[p_email], null, true) b limit 1;
    if v_reason is not null then return v_reason; end if;
  end if;

  if v_domain is not null and public.is_free_mail_domain(v_domain) then v_domain := null; end if;

  select sl.category, sl.label into v_category, v_label
    from public.suppression_list sl
    where (sl.kind = 'domain' and v_domain is not null and (v_domain = sl.value or v_domain like '%.' || sl.value))
       or (sl.kind = 'company' and v_company is not null and sl.value = v_company)
    order by case sl.category when 'do_not_contact' then 0 when 'existing_relationship' then 1 else 2 end
    limit 1;
  if v_category is not null then
    return case v_category
      when 'do_not_contact' then format('On the suppression list (%s)', v_label)
      when 'existing_relationship' then format('Existing relationship (%s)', v_label)
      else format('Contacted before (%s)', v_label) end;
  end if;

  if not p_include_crm then return null; end if;

  select l.business_name, l.status, l.status_reason, l.do_not_contact, l.last_contacted_at
    into v_label, v_status, v_status_reason, v_dnc, v_contacted
    from public.leads l
    where (l.status <> 'new' or l.last_contacted_at is not null or l.do_not_contact)
      and ((v_domain is not null and (public.norm_domain(l.domain) = v_domain or public.email_domain(l.email) = v_domain))
        or (v_company is not null and public.norm_company(l.business_name) = v_company))
    order by l.last_contacted_at desc nulls last
    limit 1;
  if not found then return null; end if;
  if v_dnc then return format('%s is on the do-not-contact list', v_label); end if;
  if v_status = 'lost' then
    return format('The team closed %s before (%s)', v_label, coalesce(nullif(v_status_reason, ''), 'lost'));
  end if;
  return format('Already contacted (%s)', v_label);
end
$function$;

revoke all on function public.lead_gen_prior_contact(text, text, text, boolean) from public, anon;
grant execute on function public.lead_gen_prior_contact(text, text, text, boolean) to authenticated, service_role;

-- Same body as 20261017000001: re-created so `returning *` carries the new run columns (brief).
create or replace function public.claim_lead_gen_run()
returns setof public.lead_gen_runs
language sql
security definer
set search_path = ''
as $$
  update public.lead_gen_runs
  set status = 'running', claimed_at = now(), stage = 'starting'
  where id = (
    select id from public.lead_gen_runs
    where status = 'queued'
    order by started_at
    limit 1
    for update skip locked
  )
  returning *;
$$;

revoke all on function public.claim_lead_gen_run() from public, anon, authenticated;
grant execute on function public.claim_lead_gen_run() to service_role;

-- Demo schema copies ------------------------------------------------------------------------------

do $$
begin
  if to_regclass('demo.lead_gen_runs') is not null then
    execute 'alter table demo.lead_gen_runs add column if not exists brief text check (brief is null or char_length(brief) <= 4000)';
    execute 'alter table demo.lead_gen_runs add column if not exists criteria jsonb';
  end if;
  if to_regclass('demo.leads') is not null then
    execute 'alter table demo.leads add column if not exists fit_score integer check (fit_score is null or fit_score between 0 and 100)';
    execute 'alter table demo.leads add column if not exists fit_segment text check (fit_segment is null or char_length(fit_segment) <= 120)';
    execute 'alter table demo.leads add column if not exists why_lead text check (why_lead is null or char_length(why_lead) <= 600)';
    execute 'alter table demo.leads add column if not exists qualification jsonb';
    execute 'alter table demo.leads add column if not exists reject_reason text check (reject_reason is null or char_length(reject_reason) <= 500)';
  end if;
  if to_regnamespace('demo') is not null and to_regclass('demo.lead_gen_candidates') is null then
    -- LIKE copies columns, checks, defaults and indexes, not the foreign keys to public tables.
    execute 'create table demo.lead_gen_candidates (like public.lead_gen_candidates including all)';
    execute 'alter table demo.lead_gen_candidates enable row level security';
    execute 'create policy "crm team read" on demo.lead_gen_candidates for select to authenticated using ((select demo.is_crm_user()))';
    execute 'grant select on demo.lead_gen_candidates to authenticated';
  end if;
end $$;
