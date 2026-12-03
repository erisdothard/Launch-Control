-- Max's Explee list (email of 2026-11-25), the "Immediate" part. docs/plans/2026-12-max-explee-list.md
--
-- * suppression_list: companies, domains and addresses the team uploads (CSV) or adds by hand, each
--   marked do_not_contact (never email), existing_relationship (a client or someone we're already
--   talking to: never cold-email) or contacted_before (an old prospect: never cold-email as if new).
--   "This needs to be enforced at the database level, rather than relying on the AI".
-- * send_block_reason(): the one answer to "may we email this person, and if not why". sendEmail calls
--   it before every send (lib/email/optOut.ts) and the worker calls it before drafting. A cold send
--   (a first email) is also stopped by existing relationships, contacted-before entries, and any lead
--   at the same company that is already in a conversation with us.
-- * Adding entries skips the queued first emails and pending drafts they now block, in the same
--   statement, so nothing waiting in a campaign goes out to them.
-- * campaign_recipients.approved_at: each email in a batch is approved on its own; changing an approved
--   email's text clears its approval (trigger), so an edit is always approved again.
-- * campaign_recipients.redraft_requested_at / redraft_note: "rewrite this one", picked up by the worker.
-- * automation_settings.agent_batches_per_day: how many batches of first emails the worker may have
--   waiting for review at once (was one).

-- Normalising helpers -----------------------------------------------------------------------------

create or replace function public.norm_company(name text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select nullif(
    regexp_replace(
      regexp_replace(lower(coalesce(name, '')), '\m(llc|l\.l\.c|inc|incorporated|ltd|limited|co|corp|corporation|company|the)\M\.?', '', 'g'),
      '[^a-z0-9]+', '', 'g'),
    '')
$function$;

create or replace function public.norm_domain(value text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select nullif(
    regexp_replace(
      split_part(split_part(regexp_replace(lower(btrim(coalesce(value, ''))), '^[a-z]+://', ''), '/', 1), '@', -1),
      '^www\.', ''),
    '')
$function$;

create or replace function public.email_domain(addr text)
 returns text
 language sql
 immutable
 set search_path to ''
as $function$
  select case when position('@' in coalesce(addr, '')) > 0 then public.norm_domain(split_part(addr, '@', 2)) end
$function$;

-- Shared mailbox providers: an address there says nothing about the company, so a domain rule or a
-- "same company" match on one would block strangers.
create or replace function public.is_free_mail_domain(d text)
 returns boolean
 language sql
 immutable
 set search_path to ''
as $function$
  select lower(coalesce(d, '')) = any (array[
    'gmail.com', 'googlemail.com', 'yahoo.com', 'ymail.com', 'hotmail.com', 'outlook.com', 'live.com',
    'msn.com', 'aol.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com', 'gmx.com',
    'mail.com', 'comcast.net', 'att.net', 'sbcglobal.net', 'verizon.net', 'cox.net', 'charter.net'])
$function$;

-- The list --------------------------------------------------------------------------------------

create table if not exists public.suppression_list (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('email', 'domain', 'company')),
  value text not null check (char_length(value) between 1 and 320),
  label text not null default '' check (char_length(label) <= 320),
  category text not null default 'do_not_contact'
    check (category in ('do_not_contact', 'existing_relationship', 'contacted_before')),
  note text not null default '' check (char_length(note) <= 1000),
  source text not null default 'manual' check (source in ('manual', 'csv', 'block')),
  created_by text,
  created_at timestamptz not null default now(),
  unique (kind, value)
);

-- value is always stored normalised, whoever writes it; label keeps what the person typed.
create or replace function public.suppression_list_normalise()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  if coalesce(new.label, '') = '' then new.label := btrim(new.value); end if;
  new.value := case new.kind
    when 'email' then lower(btrim(new.value))
    when 'domain' then public.norm_domain(new.value)
    else public.norm_company(new.value) end;
  if new.value is null then raise exception 'suppression_list: % "%" is empty after normalising', new.kind, new.label; end if;
  if new.kind = 'email' and new.value !~ '^[^@\s<>,]+@[^@\s<>,]+\.[^@\s<>,]+$' then
    raise exception 'suppression_list: "%" is not an email address', new.label;
  end if;
  if new.kind = 'domain' and public.is_free_mail_domain(new.value) then
    raise exception 'suppression_list: % is a shared mail provider; add the address instead', new.value;
  end if;
  return new;
end
$function$;

drop trigger if exists suppression_list_normalise on public.suppression_list;
create trigger suppression_list_normalise before insert or update on public.suppression_list
  for each row execute function public.suppression_list_normalise();

alter table public.suppression_list enable row level security;
drop policy if exists "crm team full access" on public.suppression_list;
create policy "crm team full access" on public.suppression_list for all to authenticated
  using ((select public.is_crm_user())) with check ((select public.is_crm_user()));

-- The gate ------------------------------------------------------------------------------------------

-- First row: the first address that must not be emailed, why (a sentence for the person), and the
-- category. No row: everyone may be emailed. Security invoker: the team and the service role can
-- read every table it touches.
create or replace function public.send_block_reason(p_emails text[], p_lead_id uuid default null, p_cold boolean default false)
 returns table (email text, reason text, category text)
 language plpgsql
 stable
 set search_path to ''
as $function$
declare
  v_email text;
  v_domain text;
  v_lead_email text;
  v_lead_name text;
  v_lead_domain text;
  v_lead_dnc boolean := false;
  v_company text;
  v_reason text;
  v_category text;
  v_label text;
  v_emails text[];
begin
  select coalesce(array_agg(distinct lower(btrim(e))) filter (where btrim(coalesce(e, '')) <> ''), '{}')
    into v_emails from unnest(coalesce(p_emails, '{}'::text[])) as e;

  if p_lead_id is not null then
    select l.email, l.business_name, l.domain, l.do_not_contact
      into v_lead_email, v_lead_name, v_lead_domain, v_lead_dnc
      from public.leads l where l.id = p_lead_id;
    if coalesce(v_lead_dnc, false) then
      return query select coalesce(v_emails[1], lower(v_lead_email)), 'Asked not to be contacted'::text, 'do_not_contact'::text;
      return;
    end if;
    v_company := public.norm_company(v_lead_name);
    v_lead_domain := public.norm_domain(v_lead_domain);
  end if;

  foreach v_email in array v_emails loop
    v_domain := public.email_domain(v_email);

    select case s.reason when 'bounce' then 'Bounced before' when 'opt_out' then 'Unsubscribed' else 'On the do-not-contact list' end
      into v_reason from public.email_suppressions s where s.email = v_email;
    if v_reason is not null then
      return query select v_email, v_reason, 'do_not_contact'::text;
      return;
    end if;

    if exists (select 1 from public.leads l where lower(l.email) = v_email and l.do_not_contact) then
      return query select v_email, 'Asked not to be contacted'::text, 'do_not_contact'::text;
      return;
    end if;

    select sl.category, sl.label into v_category, v_label
      from public.suppression_list sl
      where (sl.category = 'do_not_contact' or p_cold)
        and (
          (sl.kind = 'email' and sl.value = v_email)
          or (sl.kind = 'domain' and v_domain is not null and (v_domain = sl.value or v_domain like '%.' || sl.value))
          or (sl.kind = 'domain' and v_lead_domain is not null and (v_lead_domain = sl.value or v_lead_domain like '%.' || sl.value))
          or (sl.kind = 'company' and v_company is not null and sl.value = v_company))
      order by case sl.category when 'do_not_contact' then 0 when 'existing_relationship' then 1 else 2 end,
               case sl.kind when 'email' then 0 when 'domain' then 1 else 2 end
      limit 1;
    if v_category is not null then
      return query select v_email,
        case v_category
          when 'do_not_contact' then format('On the suppression list (%s)', v_label)
          when 'existing_relationship' then format('Existing relationship (%s): not a cold email', v_label)
          else format('Contacted before (%s): not a cold email', v_label) end,
        v_category;
      return;
    end if;

    if p_cold then
      -- Already talking to this person or their company: a cold email would look disorganised.
      select l.business_name into v_label
        from public.leads l
        where (l.status in ('replied', 'meeting', 'proposal', 'negotiation', 'converted') or l.last_reply_at is not null)
          and (
            lower(l.email) = v_email
            or (p_lead_id is not null and l.id = p_lead_id)
            or (v_domain is not null and not public.is_free_mail_domain(v_domain)
                and (public.email_domain(l.email) = v_domain or public.norm_domain(l.domain) = v_domain))
            or (v_company is not null and public.norm_company(l.business_name) = v_company))
        order by l.last_reply_at desc nulls last
        limit 1;
      if found then
        return query select v_email, format('Already in a conversation with %s', coalesce(nullif(v_label, ''), 'them')), 'existing_relationship'::text;
        return;
      end if;
    end if;
  end loop;
end
$function$;

revoke all on function public.send_block_reason(text[], uuid, boolean) from public, anon;
grant execute on function public.send_block_reason(text[], uuid, boolean) to authenticated, service_role;

-- New entries stop what's queued ---------------------------------------------------------------------

create or replace function public.suppression_list_apply()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
declare
  r record;
  v_reason text;
  v_category text;
begin
  -- First emails still waiting in a campaign (a draft batch or one already scheduled or sending).
  for r in
    select cr.id, cr.email, cr.lead_id
      from public.campaign_recipients cr
      join public.email_campaigns c on c.id = cr.campaign_id
      where cr.status = 'pending' and cr.sent_at is null
        and c.status in ('draft', 'scheduled', 'sending', 'paused')
  loop
    select b.reason into v_reason from public.send_block_reason(array[r.email], r.lead_id, true) b;
    if v_reason is not null then
      update public.campaign_recipients set status = 'skipped', skip_reason = left(v_reason, 500)
        where id = r.id and status = 'pending';
    end if;
  end loop;

  -- Follow-ups and replies waiting in Drafts: only a do-not-contact entry stops a conversation.
  for r in
    select d.id, d.to_address, d.lead_id from public.email_drafts d where d.status = 'pending'
  loop
    select b.category into v_category from public.send_block_reason(array[r.to_address], r.lead_id, false) b;
    if v_category = 'do_not_contact' then
      update public.email_drafts set status = 'discarded', error = 'On the suppression list', updated_at = now()
        where id = r.id and status = 'pending';
    end if;
  end loop;
  return null;
end
$function$;

drop trigger if exists suppression_list_apply on public.suppression_list;
create trigger suppression_list_apply after insert or update on public.suppression_list
  for each statement execute function public.suppression_list_apply();

-- Approvals and rewrites -------------------------------------------------------------------------------

alter table public.campaign_recipients add column if not exists approved_at timestamptz;
alter table public.campaign_recipients add column if not exists approved_by text;
alter table public.campaign_recipients add column if not exists redraft_requested_at timestamptz;
alter table public.campaign_recipients add column if not exists redraft_note text
  check (redraft_note is null or char_length(redraft_note) <= 1000);

create or replace function public.campaign_recipient_reapprove()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  -- Changing the words of an approved email takes its approval away, unless the same update
  -- approves it (the review page's "save and approve").
  if (new.subject_override is distinct from old.subject_override or new.body_override is distinct from old.body_override)
     and new.approved_at is not distinct from old.approved_at then
    new.approved_at := null;
    new.approved_by := null;
  end if;
  return new;
end
$function$;

drop trigger if exists campaign_recipient_reapprove on public.campaign_recipients;
create trigger campaign_recipient_reapprove before update on public.campaign_recipients
  for each row execute function public.campaign_recipient_reapprove();

create index if not exists campaign_recipients_redraft_idx on public.campaign_recipients (redraft_requested_at)
  where redraft_requested_at is not null;

-- Batches ------------------------------------------------------------------------------------------

alter table public.automation_settings add column if not exists agent_batches_per_day integer not null default 3
  check (agent_batches_per_day between 1 and 6);

-- Demo schema copies ------------------------------------------------------------------------------

do $$
begin
  if to_regclass('demo.campaign_recipients') is not null then
    execute 'alter table demo.campaign_recipients add column if not exists approved_at timestamptz';
    execute 'alter table demo.campaign_recipients add column if not exists approved_by text';
    execute 'alter table demo.campaign_recipients add column if not exists redraft_requested_at timestamptz';
    execute 'alter table demo.campaign_recipients add column if not exists redraft_note text';
  end if;
  if to_regclass('demo.automation_settings') is not null then
    execute 'alter table demo.automation_settings add column if not exists agent_batches_per_day integer not null default 3 check (agent_batches_per_day between 1 and 6)';
  end if;
  if to_regnamespace('demo') is not null and to_regclass('demo.suppression_list') is null then
    execute 'create table demo.suppression_list (like public.suppression_list including all)';
    execute 'alter table demo.suppression_list enable row level security';
    execute 'create policy "crm team full access" on demo.suppression_list for all to authenticated using ((select demo.is_crm_user())) with check ((select demo.is_crm_user()))';
    execute 'create trigger suppression_list_normalise before insert or update on demo.suppression_list for each row execute function public.suppression_list_normalise()';
    execute 'grant select, insert, update, delete on demo.suppression_list to authenticated';
  end if;
end $$;
