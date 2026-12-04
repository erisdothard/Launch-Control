-- The client demo (the `demo` schema) was missing database pieces the December features call, so
-- those features either failed there or quietly skipped a rule the live CRM enforces. Audit of
-- 2026-12-03 (public functions with no demo twin) and what this migration does about each:
--
--   send_block_reason              demo twin added below (reads demo tables). sendEmail and "Send
--                                  approved" ask it; the app falls back to the older checks only
--                                  while this migration is unapplied (crm/src/lib/email/optOut.ts).
--   suppression_list_apply         demo twin + trigger on demo.suppression_list: adding an entry
--                                  skips queued first emails and drops waiting drafts, as live does.
--   campaign_recipient_reapprove   trigger added on demo.campaign_recipients; the public function is
--                                  reused (it only touches NEW/OLD, no table), the way
--                                  suppression_list_normalise and training_items_touch already are.
--   campaign_recipient_ai_columns  same: trigger added, public function reused (it reads the JWT).
--   suppression_list_normalise     already wired to demo.suppression_list (20261203000001). No twin.
--   training_items_touch           already wired to demo.training_items (20261204000002). No twin.
--   norm_company, norm_domain, email_domain, is_free_mail_domain, is_auto_reply_subject
--                                  pure text helpers with no table behind them; the demo twins call
--                                  the public ones. No twin.
--   is_ai_client                   reads the JWT only. No twin.
--   lead_gen_prior_contact         only the Railway worker calls it, and the worker never works on
--                                  the demo schema. No twin.
--   record_message_outcome, record_meeting_outcome
--                                  feed public.outcomes for the worker's weekly strategist; nothing
--                                  in the CRM reads demo.outcomes. No twin.
--
-- Also: demo.crm_users had row security on and no policy, so the demo visitor could not read or
-- save their own colours (Settings > Colours). Two policies let a signed-in demo user read and
-- update their OWN row only.
--
-- Demo schema only. Nothing in `public` is created, changed or dropped, and every statement is
-- skipped when the demo schema (or the table it needs) is not there. A demo send stays simulated:
-- that is decided in the app (lib/email/send.ts, isDemoMode), not here.

do $outer$
begin
  if to_regnamespace('demo') is null then
    return;
  end if;

  -- The send gate, on demo data ---------------------------------------------------------------------
  if to_regclass('demo.leads') is not null and to_regclass('demo.email_suppressions') is not null
     and to_regclass('demo.suppression_list') is not null then
    execute $fn$
create or replace function demo.send_block_reason(p_emails text[], p_lead_id uuid default null, p_cold boolean default false)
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

    select case s.reason when 'bounce' then 'Bounced before' when 'opt_out' then 'Unsubscribed' else 'On the do-not-contact list' end
      into v_reason from demo.email_suppressions s where s.email = v_email;
    if v_reason is not null then
      return query select v_email, v_reason, 'do_not_contact'::text;
      return;
    end if;

    if exists (select 1 from demo.leads l where lower(l.email) = v_email and l.do_not_contact) then
      return query select v_email, 'Asked not to be contacted'::text, 'do_not_contact'::text;
      return;
    end if;

    select sl.category, sl.label into v_category, v_label
      from demo.suppression_list sl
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
  end if;

  -- New suppression entries stop what's queued, on demo data ------------------------------------------
  if to_regprocedure('demo.send_block_reason(text[], uuid, boolean)') is not null
     and to_regclass('demo.campaign_recipients') is not null and to_regclass('demo.email_campaigns') is not null
     and to_regclass('demo.email_drafts') is not null then
    execute $fn$
create or replace function demo.suppression_list_apply()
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
      from demo.campaign_recipients cr
      join demo.email_campaigns c on c.id = cr.campaign_id
      where cr.status = 'pending' and cr.sent_at is null
        and c.status in ('draft', 'scheduled', 'sending', 'paused')
  loop
    v_reason := null;
    select b.reason into v_reason from demo.send_block_reason(array[r.email], r.lead_id, true) b;
    if v_reason is not null then
      update demo.campaign_recipients set status = 'skipped', skip_reason = left(v_reason, 500)
        where id = r.id and status = 'pending';
    end if;
  end loop;

  -- Follow-ups and replies waiting in Drafts: only a do-not-contact entry stops a conversation.
  for r in
    select d.id, d.to_address, d.lead_id from demo.email_drafts d where d.status = 'pending'
  loop
    v_category := null;
    select b.category into v_category from demo.send_block_reason(array[r.to_address], r.lead_id, false) b;
    if v_category = 'do_not_contact' then
      update demo.email_drafts set status = 'discarded', error = 'On the suppression list', updated_at = now()
        where id = r.id and status = 'pending';
    end if;
  end loop;
  return null;
end
$function$
    $fn$;
    execute 'drop trigger if exists suppression_list_apply on demo.suppression_list';
    execute 'create trigger suppression_list_apply after insert or update on demo.suppression_list for each statement execute function demo.suppression_list_apply()';
  end if;

  -- Approvals on demo campaign emails behave as live ---------------------------------------------------
  if to_regclass('demo.campaign_recipients') is not null then
    if to_regprocedure('public.campaign_recipient_reapprove()') is not null then
      execute 'drop trigger if exists campaign_recipient_reapprove on demo.campaign_recipients';
      execute 'create trigger campaign_recipient_reapprove before update on demo.campaign_recipients for each row execute function public.campaign_recipient_reapprove()';
    end if;
    if to_regprocedure('public.campaign_recipient_ai_columns()') is not null then
      execute 'drop trigger if exists campaign_recipient_ai_columns on demo.campaign_recipients';
      execute 'create trigger campaign_recipient_ai_columns before update on demo.campaign_recipients for each row execute function public.campaign_recipient_ai_columns()';
    end if;
  end if;

  -- A demo user reads and updates their own crm_users row (colours) -----------------------------------
  if to_regclass('demo.crm_users') is not null then
    execute 'drop policy if exists "own row read" on demo.crm_users';
    execute 'create policy "own row read" on demo.crm_users for select to authenticated using (lower(email) = lower((select auth.jwt()) ->> ''email''))';
    execute 'drop policy if exists "own row update" on demo.crm_users';
    execute 'create policy "own row update" on demo.crm_users for update to authenticated using (lower(email) = lower((select auth.jwt()) ->> ''email'')) with check (lower(email) = lower((select auth.jwt()) ->> ''email''))';
  end if;
end
$outer$;
