-- Database fixes from the two independent reviews of 2026-12-04. Three things, all on the path that
-- decides whether an email may go. Each one makes the gate stricter; nothing is loosened.
--
-- a. campaign_recipient_reapprove(): an approved campaign email lost its approval only when its
--    words changed. Changing who it goes to (email) or the values merged into it (merge) left the
--    approval standing, so an approved email could be re-pointed at someone nobody approved it for.
--    Both now clear the approval too, unless the same update approves it (as before).
--
-- b. is_team_address(text) and is_team_domain(text) are security definer (crm_users has no read
--    policy) and any signed-in account could call them, so an account that is not on the CRM could
--    ask "is this address on the team". They now answer only a CRM user, the service role or a
--    direct database session, and say false to anyone else. send_block_reason() is unchanged in
--    this respect: it runs as its caller, and its callers are CRM users and the service role.
--
-- c. send_block_reason():
--    * An address on a list (the team's suppression list, a campaign's leave-out list, an
--      unsubscribe or a bounce) also stops the plus-tagged forms of the same mailbox, both ways:
--      dana@acme.com on the list stops dana+news@acme.com, and dana+news@acme.com on the list
--      stops dana@acme.com. The exact address still wins when both are listed.
--    * A company on a list stopped only recipients sent with a lead. A recipient with no lead (a
--      pasted or imported address) now gets its company from a lead with the same address, or
--      from the company saved on the campaign email itself (campaign_recipients.merge), and the
--      team's list and the campaign's leave-out list apply to it as well.
--    Same four arguments, same result: the first address that must not be emailed, one row.
--
-- BEHAVIOUR CHANGE ON LIVE SENDING: queued emails to a plus-tagged form of a listed, unsubscribed or
-- bounced mailbox, and queued emails to a lead-less recipient whose company is on a list, are now
-- skipped with the reason instead of sent. Editing an approved campaign email's address or merge
-- values now sends it back for approval.
--
-- The demo schema's own send_block_reason (20261205000030) gets the same two rules where it can
-- apply them (it has no campaign argument). Safe to re-run.

-- The mailbox behind an address: lowercased, without a "+tag". dana+news@acme.com -> dana@acme.com.
create or replace function public.mailbox_base(addr text)
 returns text
 language sql
 immutable
 parallel safe
 set search_path to ''
as $function$
  select regexp_replace(lower(btrim(coalesce(addr, ''))), '\+[^@]*@', '@')
$function$;

revoke all on function public.mailbox_base(text) from public, anon;
grant execute on function public.mailbox_base(text) to authenticated, service_role;

create index if not exists email_suppressions_mailbox_idx on public.email_suppressions (public.mailbox_base(email));

-- a. Approval follows the recipient and the merge values, not only the words ---------------------------

create or replace function public.campaign_recipient_reapprove()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  -- Changing the words of an approved email, who it goes to, or the values merged into it takes
  -- its approval away, unless the same update approves it (the review page's "save and approve").
  if (new.subject_override is distinct from old.subject_override
      or new.body_override is distinct from old.body_override
      or new.email is distinct from old.email
      or new.merge is distinct from old.merge)
     and new.approved_at is not distinct from old.approved_at then
    new.approved_at := null;
    new.approved_by := null;
  end if;
  return new;
end
$function$;

-- b. The team's own addresses: only the team may ask -----------------------------------------------------

create or replace function public.is_team_address(addr text)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select (public.is_crm_user() or coalesce(auth.role(), '') in ('', 'service_role'))
     and (exists (select 1 from public.crm_users u where u.email = lower(btrim(coalesce(addr, ''))))
       or exists (select 1 from public.email_accounts a
                   where lower(a.address) = lower(btrim(coalesce(addr, '')))
                      or lower(coalesce(a.mailbox, '')) = lower(btrim(coalesce(addr, '')))))
$function$;

revoke all on function public.is_team_address(text) from public, anon;
grant execute on function public.is_team_address(text) to authenticated, service_role;

create or replace function public.is_team_domain(d text)
 returns boolean
 language sql
 stable
 security definer
 set search_path to ''
as $function$
  select (public.is_crm_user() or coalesce(auth.role(), '') in ('', 'service_role'))
     and (d is not null and not public.is_free_mail_domain(d) and exists (
       select 1 from public.email_accounts a
        where public.email_domain(a.address) = d or public.email_domain(a.mailbox) = d))
$function$;

revoke all on function public.is_team_domain(text) from public, anon;
grant execute on function public.is_team_domain(text) to authenticated, service_role;

-- c. The gate ---------------------------------------------------------------------------------------------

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
  v_base text;
  v_domain text;
  v_lead_email text;
  v_lead_name text;
  v_lead_domain text;
  v_lead_dnc boolean := false;
  v_company text;
  v_companies text[];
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
    -- The same mailbox with or without a "+tag".
    v_base := public.mailbox_base(v_email);

    -- Every company this recipient can be tied to: the lead the email is on, a lead with this
    -- address, and the company saved on this campaign's own email to them. A recipient with no
    -- lead is no longer invisible to a company on a list.
    select coalesce(array_agg(distinct c) filter (where c is not null), '{}') into v_companies
      from (
        select v_company as c
        union all
        select public.norm_company(l.business_name) from public.leads l where lower(l.email) = v_email
        union all
        select public.norm_company(cr.merge ->> 'company')
          from public.campaign_recipients cr
          where p_campaign_id is not null and cr.campaign_id = p_campaign_id and lower(cr.email) = v_email
      ) companies;

    v_reason := null;
    select case s.reason when 'bounce' then 'Bounced before' when 'opt_out' then 'Unsubscribed' else 'On the do-not-contact list' end
      into v_reason from public.email_suppressions s
      where s.email = v_email or public.mailbox_base(s.email) = v_base
      order by (s.email = v_email) desc, case s.reason when 'opt_out' then 0 when 'bounce' then 1 else 2 end
      limit 1;
    if v_reason is not null then
      return query select v_email, v_reason, 'do_not_contact'::text;
      return;
    end if;

    if exists (select 1 from public.leads l where lower(l.email) = v_email and l.do_not_contact) then
      return query select v_email, 'Asked not to be contacted'::text, 'do_not_contact'::text;
      return;
    end if;

    v_category := null;
    select sl.category, sl.label into v_category, v_label
      from public.suppression_list sl
      where (sl.category = 'do_not_contact' or p_cold)
        and (
          (sl.kind = 'email' and (sl.value = v_email or public.mailbox_base(sl.value) = v_base))
          or (sl.kind = 'domain' and v_domain is not null and (v_domain = sl.value or v_domain like '%.' || sl.value))
          or (sl.kind = 'domain' and v_lead_domain is not null and (v_lead_domain = sl.value or v_lead_domain like '%.' || sl.value))
          or (sl.kind = 'company' and sl.value = any (v_companies)))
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
            (cs.kind = 'email' and (cs.value = v_email or public.mailbox_base(cs.value) = v_base))
            or (cs.kind = 'domain' and v_domain is not null and (v_domain = cs.value or v_domain like '%.' || cs.value))
            or (cs.kind = 'domain' and v_lead_domain is not null and (v_lead_domain = cs.value or v_lead_domain like '%.' || cs.value))
            or (cs.kind = 'company' and cs.value = any (v_companies)))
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

-- Demo schema copy -------------------------------------------------------------------------------
-- The demo's gate has three arguments and no campaign: it gets the plus-tag rule and the company of
-- a lead with the same address. Only where 20261205000030 has created it.

do $outer$
begin
  if to_regnamespace('demo') is null or to_regprocedure('demo.send_block_reason(text[], uuid, boolean)') is null then
    return;
  end if;
  execute $fn$
create or replace function demo.send_block_reason(p_emails text[], p_lead_id uuid default null, p_cold boolean default false)
 returns table (email text, reason text, category text)
 language plpgsql
 stable
 set search_path to ''
as $function$
declare
  v_email text;
  v_base text;
  v_domain text;
  v_lead_email text;
  v_lead_name text;
  v_lead_domain text;
  v_lead_dnc boolean := false;
  v_company text;
  v_companies text[];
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
      from demo.leads l where l.id = p_lead_id;
    if coalesce(v_lead_dnc, false) then
      return query select coalesce(v_emails[1], lower(v_lead_email)), 'Asked not to be contacted'::text, 'do_not_contact'::text;
      return;
    end if;
    v_company := public.norm_company(v_lead_name);
    v_lead_domain := public.norm_domain(v_lead_domain);
  end if;

  foreach v_email in array v_emails loop
    v_domain := public.email_domain(v_email);
    v_base := public.mailbox_base(v_email);

    select coalesce(array_agg(distinct c) filter (where c is not null), '{}') into v_companies
      from (
        select v_company as c
        union all
        select public.norm_company(l.business_name) from demo.leads l where lower(l.email) = v_email
      ) companies;

    v_reason := null;
    select case s.reason when 'bounce' then 'Bounced before' when 'opt_out' then 'Unsubscribed' else 'On the do-not-contact list' end
      into v_reason from demo.email_suppressions s
      where s.email = v_email or public.mailbox_base(s.email) = v_base
      order by (s.email = v_email) desc, case s.reason when 'opt_out' then 0 when 'bounce' then 1 else 2 end
      limit 1;
    if v_reason is not null then
      return query select v_email, v_reason, 'do_not_contact'::text;
      return;
    end if;

    if exists (select 1 from demo.leads l where lower(l.email) = v_email and l.do_not_contact) then
      return query select v_email, 'Asked not to be contacted'::text, 'do_not_contact'::text;
      return;
    end if;

    v_category := null;
    select sl.category, sl.label into v_category, v_label
      from demo.suppression_list sl
      where (sl.category = 'do_not_contact' or p_cold)
        and (
          (sl.kind = 'email' and (sl.value = v_email or public.mailbox_base(sl.value) = v_base))
          or (sl.kind = 'domain' and v_domain is not null and (v_domain = sl.value or v_domain like '%.' || sl.value))
          or (sl.kind = 'domain' and v_lead_domain is not null and (v_lead_domain = sl.value or v_lead_domain like '%.' || sl.value))
          or (sl.kind = 'company' and sl.value = any (v_companies)))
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
        from demo.leads l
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
$function$
  $fn$;
  execute 'revoke all on function demo.send_block_reason(text[], uuid, boolean) from public, anon';
  execute 'grant execute on function demo.send_block_reason(text[], uuid, boolean) to authenticated, service_role';
end
$outer$;

notify pgrst, 'reload schema';
