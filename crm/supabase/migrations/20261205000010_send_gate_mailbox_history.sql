-- Phase 0 of Max's Nov 25 list, sections 2, 3 and 9: the send gate learns two more things.
--
-- * Mailbox history. send_block_reason() only looked at leads and the suppression list, so someone
--   Max emailed from Outlook who is not a lead was treated as a stranger. A cold email (a campaign's
--   first email) is now also stopped when the mailbox shows mail with that address, or with anyone at
--   the same company domain, that is not on a lead (email_messages.lead_id is null):
--     - they wrote to us  -> existing_relationship ("Already emailing with ...")
--     - only we wrote     -> contacted_before      ("... was emailed before")
--   do_not_contact still comes only from opt-outs, bounces and the suppression list, so the three-way
--   split holds. The team's own addresses and domain never count. A follow-up or a reply (p_cold
--   false) is not affected. lead_gen_prior_contact() gets the same check for a business that is not a
--   lead yet.
-- * Per-campaign leave-out list (campaign_suppressions): extra addresses, domains and companies one
--   campaign must not email, on top of the team-wide list. The gate takes the campaign as a fourth
--   argument; callers that pass three arguments keep working.
--
-- Behaviour change on the live CRM: a queued first email to someone the mailbox already has mail
-- with (outside a lead) is now skipped with the reason instead of sent.
--
-- Additive. The function is dropped and re-created because it gains an argument.

-- Addresses in a header value ---------------------------------------------------------------------

-- Every address in "Dana <dana@x.com>, sam@y.com", lowercased.
create or replace function public.address_list(value text)
 returns text[]
 language sql
 immutable
 parallel safe
 set search_path to ''
as $function$
  select coalesce(array_agg(distinct lower(m[1])), '{}'::text[])
    from regexp_matches(coalesce(value, ''), '([^\s<>,;:"()]+@[^\s<>,;:"()]+\.[^\s<>,;:"()]+)', 'g') as m
$function$;

-- The other side of a message: who wrote to us, or who we wrote to (To and Cc).
create or replace function public.message_counterparts(p_direction text, p_from text, p_to text, p_cc text)
 returns text[]
 language sql
 immutable
 parallel safe
 set search_path to ''
as $function$
  select public.address_list(
    case when p_direction = 'in' then coalesce(p_from, '')
         else coalesce(p_to, '') || ',' || coalesce(p_cc, '') end)
$function$;

create or replace function public.message_counterpart_domains(p_direction text, p_from text, p_to text, p_cc text)
 returns text[]
 language sql
 immutable
 parallel safe
 set search_path to ''
as $function$
  select coalesce(array_agg(distinct public.email_domain(a)) filter (where public.email_domain(a) is not null), '{}'::text[])
    from unnest(public.message_counterparts(p_direction, p_from, p_to, p_cc)) as a
$function$;

-- Only mail that is not on a lead is searched, so the indexes cover only those rows.
create index if not exists email_messages_unlinked_addresses_idx on public.email_messages
  using gin (public.message_counterparts(direction, from_address, to_address, cc_address))
  where lead_id is null;
create index if not exists email_messages_unlinked_domains_idx on public.email_messages
  using gin (public.message_counterpart_domains(direction, from_address, to_address, cc_address))
  where lead_id is null;

-- The cross-queue duplicate check (lib/campaigns/queueConflict.ts) looks people up by address.
create index if not exists campaign_recipients_email_lower_idx on public.campaign_recipients (lower(email));
create index if not exists email_drafts_to_lower_idx on public.email_drafts (lower(to_address)) where status = 'pending';

-- The team's own addresses -----------------------------------------------------------------------

-- A CRM login, a sending address or its mailbox. Security definer: crm_users has no read policy.
create or replace function public.is_team_address(addr text)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select exists (select 1 from public.crm_users u where u.email = lower(btrim(coalesce(addr, ''))))
      or exists (select 1 from public.email_accounts a
                  where lower(a.address) = lower(btrim(coalesce(addr, '')))
                     or lower(coalesce(a.mailbox, '')) = lower(btrim(coalesce(addr, ''))))
$function$;

revoke all on function public.is_team_address(text) from public, anon;
grant execute on function public.is_team_address(text) to authenticated, service_role;

-- The company domain we send from (never a shared mail provider).
create or replace function public.is_team_domain(d text)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select d is not null and not public.is_free_mail_domain(d) and exists (
    select 1 from public.email_accounts a
     where public.email_domain(a.address) = d or public.email_domain(a.mailbox) = d)
$function$;

revoke all on function public.is_team_domain(text) from public, anon;
grant execute on function public.is_team_domain(text) to authenticated, service_role;

-- Mailbox history -----------------------------------------------------------------------------------

-- Mail with this address, or with anyone at this company domain, that is not on a lead. No row:
-- nothing found. p_campaign_id: that campaign's own emails don't count against it.
create or replace function public.mailbox_history(p_email text, p_domain text, p_campaign_id uuid default null)
 returns table (category text, reason text)
 language plpgsql
 stable
 set search_path to ''
as $function$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_domain text := public.norm_domain(p_domain);
  v_in boolean;
  v_out boolean;
begin
  -- The team's own logins, sending addresses and company domain are never "contacted before".
  if v_email <> '' and (public.is_team_address(v_email) or public.is_team_domain(public.email_domain(v_email))) then
    return;
  end if;

  if v_email <> '' then
    select coalesce(bool_or(m.direction = 'in' and not public.is_auto_reply_subject(m.subject)), false),
           coalesce(bool_or(m.direction = 'out' or public.is_auto_reply_subject(m.subject)), false)
      into v_in, v_out
      from public.email_messages m
      where m.lead_id is null
        and public.message_counterparts(m.direction, m.from_address, m.to_address, m.cc_address) @> array[v_email]
        and (m.direction = 'in'
          or (m.status = 'sent' and (p_campaign_id is null or m.campaign_id is distinct from p_campaign_id)));
    if v_in then
      return query select 'existing_relationship'::text,
        format('Already emailing with %s (found in the mailbox, not on a lead): not a cold email', v_email);
      return;
    end if;
    if v_out then
      return query select 'contacted_before'::text,
        format('Contacted before (%s was emailed from the mailbox): not a cold email', v_email);
      return;
    end if;
  end if;

  if v_domain is null and v_email <> '' then v_domain := public.email_domain(v_email); end if;
  if v_domain is null or public.is_free_mail_domain(v_domain) or public.is_team_domain(v_domain) then return; end if;

  select coalesce(bool_or(m.direction = 'in' and not public.is_auto_reply_subject(m.subject)), false),
         coalesce(bool_or(m.direction = 'out' or public.is_auto_reply_subject(m.subject)), false)
    into v_in, v_out
    from public.email_messages m
    where m.lead_id is null
      and public.message_counterpart_domains(m.direction, m.from_address, m.to_address, m.cc_address) @> array[v_domain]
      and (m.direction = 'in'
        or (m.status = 'sent' and (p_campaign_id is null or m.campaign_id is distinct from p_campaign_id)));
  if v_in then
    return query select 'existing_relationship'::text,
      format('Already emailing with someone at %s (found in the mailbox, not on a lead): not a cold email', v_domain);
    return;
  end if;
  if v_out then
    return query select 'contacted_before'::text,
      format('Contacted before (someone at %s was emailed from the mailbox): not a cold email', v_domain);
    return;
  end if;
end
$function$;

revoke all on function public.mailbox_history(text, text, uuid) from public, anon;
grant execute on function public.mailbox_history(text, text, uuid) to authenticated, service_role;

-- Per-campaign leave-out list --------------------------------------------------------------------

create table if not exists public.campaign_suppressions (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.email_campaigns (id) on delete cascade,
  kind text not null check (kind in ('email', 'domain', 'company')),
  value text not null check (char_length(value) between 1 and 320),
  label text not null default '' check (char_length(label) <= 320),
  created_by text,
  created_at timestamptz not null default now(),
  unique (campaign_id, kind, value)
);

-- Same normalising as the team-wide list: value is stored normalised, label keeps what was typed.
drop trigger if exists campaign_suppressions_normalise on public.campaign_suppressions;
create trigger campaign_suppressions_normalise before insert or update on public.campaign_suppressions
  for each row execute function public.suppression_list_normalise();

alter table public.campaign_suppressions enable row level security;
drop policy if exists "crm team full access" on public.campaign_suppressions;
create policy "crm team full access" on public.campaign_suppressions for all to authenticated
  using ((select public.is_crm_user())) with check ((select public.is_crm_user()));
grant select, insert, update, delete on public.campaign_suppressions to authenticated;

-- The gate ------------------------------------------------------------------------------------------

drop function if exists public.send_block_reason(text[], uuid, boolean);

-- First row: the first address that must not be emailed, why (a sentence for the person), and the
-- category: do_not_contact, existing_relationship, contacted_before, or campaign_exclusion (on this
-- campaign's own leave-out list). No row: everyone may be emailed.
create or replace function public.send_block_reason(
  p_emails text[], p_lead_id uuid default null, p_cold boolean default false, p_campaign_id uuid default null)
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

    -- This campaign's own leave-out list: first emails and follow-ups alike.
    if p_campaign_id is not null then
      v_label := null;
      select cs.label into v_label
        from public.campaign_suppressions cs
        where cs.campaign_id = p_campaign_id
          and (
            (cs.kind = 'email' and cs.value = v_email)
            or (cs.kind = 'domain' and v_domain is not null and (v_domain = cs.value or v_domain like '%.' || cs.value))
            or (cs.kind = 'domain' and v_lead_domain is not null and (v_lead_domain = cs.value or v_lead_domain like '%.' || cs.value))
            or (cs.kind = 'company' and v_company is not null and cs.value = v_company))
        order by case cs.kind when 'email' then 0 when 'domain' then 1 else 2 end
        limit 1;
      if found then
        return query select v_email, format('On this campaign''s leave-out list (%s)', v_label), 'campaign_exclusion'::text;
        return;
      end if;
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

      -- Mail in the connected mailbox that is not on a lead: with this address, their email's
      -- domain, or the lead's own website domain.
      v_category := null;
      select h.category, h.reason into v_category, v_reason
        from public.mailbox_history(v_email, v_domain, p_campaign_id) h limit 1;
      if v_category is null and v_lead_domain is not null and v_lead_domain is distinct from v_domain then
        select h.category, h.reason into v_category, v_reason
          from public.mailbox_history(null, v_lead_domain, p_campaign_id) h limit 1;
      end if;
      if v_category is not null then
        return query select v_email, v_reason, v_category;
        return;
      end if;
    end if;
  end loop;
end
$function$;

revoke all on function public.send_block_reason(text[], uuid, boolean, uuid) from public, anon;
grant execute on function public.send_block_reason(text[], uuid, boolean, uuid) to authenticated, service_role;

-- Lead gen's "have we dealt with this company before" -------------------------------------------------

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

  -- Mail with the company's own domain in the connected mailbox that is not on a lead. Not CRM lead
  -- data, so it is checked whatever p_include_crm says.
  if v_domain is not null then
    select h.reason into v_reason from public.mailbox_history(null, v_domain, null) h limit 1;
    if v_reason is not null then return v_reason; end if;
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

-- Demo schema copy -------------------------------------------------------------------------------
-- The demo keeps its older checks (it has no send_block_reason); it only needs the new table.

do $$
begin
  if to_regnamespace('demo') is not null and to_regclass('demo.email_campaigns') is not null
     and to_regclass('demo.campaign_suppressions') is null then
    execute 'create table demo.campaign_suppressions (like public.campaign_suppressions including defaults including constraints including indexes)';
    execute 'alter table demo.campaign_suppressions add constraint campaign_suppressions_campaign_fk foreign key (campaign_id) references demo.email_campaigns (id) on delete cascade';
    execute 'alter table demo.campaign_suppressions enable row level security';
    execute 'create policy "crm team full access" on demo.campaign_suppressions for all to authenticated using ((select demo.is_crm_user())) with check ((select demo.is_crm_user()))';
    execute 'create trigger campaign_suppressions_normalise before insert or update on demo.campaign_suppressions for each row execute function public.suppression_list_normalise()';
    execute 'grant select, insert, update, delete on demo.campaign_suppressions to authenticated';
  end if;
end $$;

-- The gate gained an argument: PostgREST has to see the new signature.
notify pgrst, 'reload schema';
