-- Analytics capture (Max's list of 2026-11-25, section 14). docs/plans/2026-12-max-explee-list.md
--
-- The Analytics page (src/app/(admin)/admin/analytics) needs three things the database did not keep:
--
-- * deals.stage_changed_at: when a deal last changed stage. Stamped by a trigger from now on. Deals
--   that existed before this migration keep null: nobody recorded when they moved, and it is not
--   guessed here.
-- * outcomes 'proposal' / 'closed_won' / 'closed_lost': the outcomes table has allowed these events
--   since 20261026000001 and nothing ever wrote them. A trigger on deals writes one per deal and
--   event, guarded by a unique index like the message and meeting outcomes (20261028000001).
--     proposal     the deal entered the Proposal stage (created there, or moved there)
--     closed_won   the deal was marked won
--     closed_lost  the deal was marked lost
--   A deal reopened after being closed loses its closed_* row, and a deleted deal loses all three,
--   so a mis-click never counts forever. A deal that skips Proposal writes no proposal row: the
--   database records what happened, not what probably happened.
--   The capture can never stop someone moving a deal: any failure inside it is downgraded to a
--   warning.
-- * cost_entries: what the outreach cost, entered by the owner or logged as usage by the worker.
--   `amount` is dollars and has NO default; a usage row (tokens, search calls) carries a quantity
--   and stays unpriced (amount null) until someone enters a price. Nothing here invents a price.
--
-- And one view, analytics_lead_outreach: one row per emailed lead (emails sent, failures, the first
-- campaign and subject that reached them, replies and how they were labelled), so the page does not
-- pull every message into the app to count them. security_invoker: the reader's RLS applies.
--
-- "Positive" is interested, pricing or more_info; "later" is counted on its own. The same list
-- lives in src/lib/analytics/definitions.ts (POSITIVE_REPLY_CATEGORIES); a node test compares the two.
--
-- The demo schema gets the same column, triggers, table and view. demo.outcomes did not exist
-- (20261028000001 left the demo alone); it is created here so the demo's Analytics page can count
-- proposals too. Additive and safe to re-run.

alter table public.deals add column if not exists stage_changed_at timestamptz;

create unique index if not exists outcomes_deal_event
  on public.outcomes ((meta->>'deal_id'), event) where meta ? 'deal_id';

-- Costs -------------------------------------------------------------------------------------------

create table if not exists public.cost_entries (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('ai_usage', 'search_usage', 'sending', 'software', 'people', 'other')),
  label text not null default '' check (char_length(label) <= 200),
  -- Usage the worker can count without knowing a price (tokens, search calls).
  quantity numeric check (quantity is null or quantity >= 0),
  unit text check (unit is null or char_length(unit) <= 40),
  -- Dollars. Null means "no price entered yet", which is not the same as free.
  amount numeric check (amount is null or amount >= 0),
  incurred_on date not null default public.team_today(),
  run_id uuid references public.lead_gen_runs (id) on delete set null,
  campaign_id uuid references public.email_campaigns (id) on delete set null,
  note text not null default '' check (char_length(note) <= 1000),
  created_by text,
  created_at timestamptz not null default now(),
  check (quantity is not null or amount is not null)
);

create index if not exists cost_entries_incurred_idx on public.cost_entries (incurred_on desc);

-- The team reads costs; only the owner enters them (the worker writes usage with the service role,
-- which bypasses RLS). Same shape as system_flags in 20261028000002.
alter table public.cost_entries enable row level security;
drop policy if exists "crm team read" on public.cost_entries;
create policy "crm team read" on public.cost_entries for select to authenticated
  using ((select public.is_crm_user()));
drop policy if exists "owner writes costs" on public.cost_entries;
create policy "owner writes costs" on public.cost_entries for all to authenticated
  using ((select public.is_crm_user()) and lower((select auth.jwt() ->> 'email')) = 'eris@golaunchcontrol.com')
  with check ((select public.is_crm_user()) and lower((select auth.jwt() ->> 'email')) = 'eris@golaunchcontrol.com');
revoke all on public.cost_entries from public, anon;
grant select, insert, update, delete on public.cost_entries to authenticated;
grant all on public.cost_entries to service_role;

-- Demo copies of the tables -------------------------------------------------------------------------

do $$
begin
  if to_regnamespace('demo') is null then return; end if;
  if to_regclass('demo.deals') is not null then
    execute 'alter table demo.deals add column if not exists stage_changed_at timestamptz';
  end if;
  if to_regclass('demo.outcomes') is null then
    -- LIKE copies columns, checks, defaults and indexes, not the foreign keys to public tables.
    execute 'create table demo.outcomes (like public.outcomes including all)';
    execute 'alter table demo.outcomes enable row level security';
    execute 'create policy "crm team read" on demo.outcomes for select to authenticated using ((select demo.is_crm_user()))';
    execute 'revoke all on demo.outcomes from public, anon';
    execute 'grant select on demo.outcomes to authenticated';
    execute 'grant all on demo.outcomes to service_role';
  end if;
  execute 'create unique index if not exists outcomes_deal_event on demo.outcomes ((meta->>''deal_id''), event) where meta ? ''deal_id''';
  if to_regclass('demo.cost_entries') is null then
    execute 'create table demo.cost_entries (like public.cost_entries including all)';
    execute 'alter table demo.cost_entries enable row level security';
    -- Read-only in the demo: nobody enters costs there.
    execute 'create policy "crm team read" on demo.cost_entries for select to authenticated using ((select demo.is_crm_user()))';
    execute 'revoke all on demo.cost_entries from public, anon';
    execute 'grant select on demo.cost_entries to authenticated';
    execute 'grant all on demo.cost_entries to service_role';
  end if;
end $$;

-- Triggers and the view, in public and demo ---------------------------------------------------------

do $outer$
declare
  v_schema text;
  v_template constant text := $tpl$
create or replace function __S__.stamp_deal_stage_changed()
 returns trigger
 language plpgsql
 set search_path to ''
as $fn$
begin
  if tg_op = 'INSERT' then
    new.stage_changed_at := coalesce(new.stage_changed_at, new.created_at, now());
  elsif new.stage is distinct from old.stage then
    new.stage_changed_at := now();
  end if;
  return new;
end
$fn$;

create or replace function __S__.record_deal_outcome()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $fn$
declare
  v_deal uuid;
  v_event text;
  v_lead uuid;
  v_segment text;
  v_source text;
begin
  if tg_op = 'DELETE' then v_deal := old.id; else v_deal := new.id; end if;
  -- Counting must never stop someone moving a deal: anything that goes wrong here is a warning.
  begin
    if to_regclass('__S__.outcomes') is null then return null; end if;

    if tg_op = 'DELETE' then
      delete from __S__.outcomes
        where meta->>'deal_id' = v_deal::text and event in ('proposal', 'closed_won', 'closed_lost');
      return null;
    end if;

    if tg_op = 'UPDATE' then
      if new.stage is not distinct from old.stage then return null; end if;
      -- Reopened after being closed: that closing no longer counts.
      if old.stage in ('won', 'lost') then
        delete from __S__.outcomes
          where meta->>'deal_id' = v_deal::text
            and event = case old.stage when 'won' then 'closed_won' else 'closed_lost' end;
      end if;
    end if;

    v_event := case new.stage
      when 'proposal' then 'proposal' when 'won' then 'closed_won' when 'lost' then 'closed_lost' end;
    if v_event is null then return null; end if;

    if new.from_lead_id is not null then
      select l.id, l.segment, l.source into v_lead, v_segment, v_source
        from __S__.leads l where l.id = new.from_lead_id;
    end if;

    insert into __S__.outcomes (lead_id, cohort, event, occurred_at, meta)
    values (
      v_lead,
      coalesce(v_segment, ''),
      v_event,
      case when tg_op = 'INSERT' then coalesce(new.created_at, now()) else now() end,
      jsonb_strip_nulls(jsonb_build_object(
        'deal_id', v_deal::text,
        'lead_source', v_source,
        'value', new.value,
        'from_stage', case when tg_op = 'UPDATE' then old.stage end
      ))
    )
    on conflict ((meta->>'deal_id'), event) where meta ? 'deal_id' do nothing;
  exception when others then
    raise warning 'record_deal_outcome: deal % not counted: %', v_deal, sqlerrm;
  end;
  return null;
end
$fn$;

revoke all on function __S__.record_deal_outcome() from public, anon, authenticated;

drop trigger if exists deals_stage_changed on __S__.deals;
create trigger deals_stage_changed
  before insert or update of stage on __S__.deals
  for each row execute function __S__.stamp_deal_stage_changed();

drop trigger if exists deals_record_outcome on __S__.deals;
create trigger deals_record_outcome
  after insert or delete or update of stage on __S__.deals
  for each row execute function __S__.record_deal_outcome();

-- One row per lead we have emailed. A reply counts only after our first email to that lead, and
-- never when it is automatic (same rule as record_message_outcome and apply_reply_category).
create or replace view __S__.analytics_lead_outreach
with (security_invoker = true) as
with sent as (
  select m.lead_id,
         count(*) as emails_sent,
         min(m.created_at) as first_sent_at,
         (array_agg(m.campaign_id order by m.created_at, m.id))[1] as first_campaign_id,
         (array_agg(m.subject order by m.created_at, m.id))[1] as first_subject
  from __S__.email_messages m
  where m.lead_id is not null and m.direction = 'out' and m.status = 'sent'
  group by m.lead_id
), failed as (
  select m.lead_id, count(*) as emails_failed
  from __S__.email_messages m
  where m.lead_id is not null and m.direction = 'out' and m.status = 'failed'
  group by m.lead_id
), replies as (
  select m.lead_id,
         count(*) as replies,
         count(*) filter (where m.reply_category in ('interested', 'pricing', 'more_info')) as positive_replies,
         count(*) filter (where m.reply_category = 'later') as later_replies,
         count(*) filter (where m.reply_category is null) as unlabelled_replies,
         min(m.created_at) as first_reply_at
  from __S__.email_messages m
  join sent s on s.lead_id = m.lead_id
  where m.direction = 'in'
    and m.created_at > s.first_sent_at
    and not public.is_auto_reply_subject(m.subject)
    and coalesce(m.reply_category, '') not in ('out_of_office', 'auto_reply')
  group by m.lead_id
)
select coalesce(s.lead_id, f.lead_id) as lead_id,
       coalesce(s.emails_sent, 0)::integer as emails_sent,
       coalesce(f.emails_failed, 0)::integer as emails_failed,
       s.first_sent_at,
       s.first_campaign_id,
       s.first_subject,
       coalesce(r.replies, 0)::integer as replies,
       coalesce(r.positive_replies, 0)::integer as positive_replies,
       coalesce(r.later_replies, 0)::integer as later_replies,
       coalesce(r.unlabelled_replies, 0)::integer as unlabelled_replies,
       r.first_reply_at
from sent s
full outer join failed f on f.lead_id = s.lead_id
left join replies r on r.lead_id = s.lead_id;

revoke all on __S__.analytics_lead_outreach from public, anon;
grant select on __S__.analytics_lead_outreach to authenticated, service_role;

-- What the deals already say. Stages are facts; the dates are not known, so these rows carry the
-- deal's created_at and are marked backfilled. Only deals sitting in Proposal get a proposal row.
insert into __S__.outcomes (lead_id, cohort, event, occurred_at, meta)
select l.id,
       coalesce(l.segment, ''),
       case d.stage when 'proposal' then 'proposal' when 'won' then 'closed_won' else 'closed_lost' end,
       d.created_at,
       jsonb_strip_nulls(jsonb_build_object(
         'deal_id', d.id::text,
         'lead_source', l.source,
         'value', d.value,
         'backfilled', true
       ))
from __S__.deals d
left join __S__.leads l on l.id = d.from_lead_id
where d.stage in ('proposal', 'won', 'lost')
on conflict ((meta->>'deal_id'), event) where meta ? 'deal_id' do nothing;
$tpl$;
begin
  foreach v_schema in array array['public', 'demo'] loop
    if to_regnamespace(v_schema) is null
       or to_regclass(v_schema || '.deals') is null
       or to_regclass(v_schema || '.leads') is null
       or to_regclass(v_schema || '.email_messages') is null
       or to_regclass(v_schema || '.outcomes') is null then
      continue;
    end if;
    execute replace(v_template, '__S__', v_schema);
  end loop;
end
$outer$;
