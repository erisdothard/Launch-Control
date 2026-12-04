-- Phase 0 of Max's Nov 25 list, section 8: a reply that points us to someone else makes a lead for
-- that person, linked to the lead who referred them. Until now a referral only made a task.
--
-- * leads.referred_by_lead_id: the lead whose reply named this person.
-- * create_referral_lead(message, name, email, title): called after a reply is labelled "referral"
--   (by the worker, or by the CRM when a person picks the label) with the name and address the reply
--   actually gave. It adds the person as a new lead at the same company, or links an existing lead
--   with that address, moves the reply's open task onto them, and writes both activity logs. It does
--   nothing when neither a name nor an address was given (the existing task stays), and never adds
--   someone who opted out, bounced or is marked do not contact. Nothing is sent or drafted: the
--   company is already in a conversation, so the send gate keeps cold email away from the new lead.
--
-- Additive. Same function in public and demo.

alter table public.leads add column if not exists referred_by_lead_id uuid references public.leads (id) on delete set null;
create index if not exists leads_referred_by_idx on public.leads (referred_by_lead_id) where referred_by_lead_id is not null;

do $$
begin
  if to_regclass('demo.leads') is not null then
    execute 'alter table demo.leads add column if not exists referred_by_lead_id uuid references demo.leads (id) on delete set null';
  end if;
end $$;

do $outer$
declare
  v_schema text;
  v_template constant text := $tpl$
create or replace function __S__.create_referral_lead(
  p_message_id uuid,
  p_name text default '',
  p_email text default '',
  p_title text default ''
)
 returns text
 language plpgsql
 set search_path to ''
as $fn$
declare
  m record;
  l record;
  v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 120);
  v_title text := left(btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g')), 120);
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_from text;
  v_who text;
  v_existing uuid;
  v_new uuid;
  v_task_title text;
begin
  select * into m from __S__.email_messages where id = p_message_id;
  if not found then raise exception 'No such message'; end if;
  if m.direction <> 'in' or m.lead_id is null then return 'not a reply on a lead'; end if;
  if m.reply_category is distinct from 'referral' then return 'not labelled as a referral'; end if;
  select * into l from __S__.leads where id = m.lead_id;
  if not found then return 'not a reply on a lead'; end if;

  -- An address that isn't one, or is the sender's own, is not a referral address.
  v_from := lower(btrim(coalesce(m.from_address, '')));
  if v_email !~ '^[^@\s<>,]+@[^@\s<>,]+\.[^@\s<>,]+$' or v_email = v_from or v_email = lower(btrim(coalesce(l.email, ''))) then
    v_email := '';
  end if;
  if v_name = '' and v_email = '' then return 'nothing to add: no name or address in the reply'; end if;
  v_who := coalesce(nullif(v_name, ''), v_email);

  if v_email <> '' then
    if exists (select 1 from __S__.email_suppressions s where s.email = v_email)
       or exists (select 1 from __S__.leads x where lower(x.email) = v_email and x.do_not_contact) then
      return 'not added: that address is on do not contact';
    end if;
    select x.id into v_existing from __S__.leads x where lower(x.email) = v_email order by x.created_at limit 1;
  else
    select x.id into v_existing from __S__.leads x
      where x.referred_by_lead_id = l.id and lower(coalesce(x.contact_name, '')) = lower(v_name) limit 1;
  end if;

  if v_existing is not null then
    if v_existing <> l.id then
      update __S__.leads set referred_by_lead_id = l.id where id = v_existing and referred_by_lead_id is null;
    end if;
    v_new := v_existing;
  else
    insert into __S__.leads (business_name, email, status, source, notes, contact_name, contact_title,
                             segment, city, state, website, referred_by_lead_id, next_action)
      values (
        coalesce(nullif(btrim(l.business_name), ''), v_who),
        v_email, 'new', 'Referral',
        left(format('Referred by %s%s in a reply on %s.%s',
          coalesce(nullif(btrim(l.contact_name), ''), nullif(v_from, ''), 'a contact'),
          case when coalesce(btrim(l.business_name), '') <> '' then ' at ' || btrim(l.business_name) else '' end,
          to_char(m.created_at at time zone 'America/New_York', 'Mon FMDD, YYYY'),
          case when coalesce(m.reply_reason, '') <> '' then ' ' || m.reply_reason else '' end), 1000),
        nullif(v_name, ''), nullif(v_title, ''),
        l.segment, l.city, l.state, l.website, l.id,
        case when v_email = '' then 'Find their email address, then write to them'
             else 'Write to them personally and mention who referred you' end)
      returning id into v_new;
  end if;

  insert into __S__.activity_log (entity_type, entity_id, entity_label, action, detail)
    values ('lead', l.id::text, coalesce(l.business_name, ''), 'updated',
      left(format('Referred us to %s%s', v_who, case when v_existing is not null then ' (already a lead)' else ': added as a new lead' end), 500));
  if v_existing is null then
    insert into __S__.activity_log (entity_type, entity_id, entity_label, action, detail)
      values ('lead', v_new::text, coalesce(l.business_name, ''), 'created',
        left(format('Added from a referral by %s', coalesce(nullif(btrim(l.contact_name), ''), nullif(v_from, ''), 'a contact')), 500));
  end if;

  -- The reply's open task ("Get in touch with the person they named") now names them and opens their lead.
  v_task_title := left(format('Write to %s (referred by %s)', v_who,
    coalesce(nullif(btrim(l.contact_name), ''), nullif(btrim(l.business_name), ''), 'a contact')), 200);
  update __S__.tasks set title = v_task_title, related_type = 'lead', related_id = v_new,
                         related_label = coalesce(l.business_name, '')
    where source_message_id = m.id and not done;
  if not found then
    insert into __S__.tasks (title, due_date, done, related_type, related_id, related_label, source_message_id)
      values (v_task_title, public.team_today(), false, 'lead', v_new, coalesce(l.business_name, ''), m.id);
  end if;

  return case when v_existing is not null then 'linked to an existing lead' else 'lead added' end;
end
$fn$;
$tpl$;
begin
  foreach v_schema in array array['public', 'demo'] loop
    if to_regnamespace(v_schema) is null or to_regclass(v_schema || '.email_messages') is null then
      continue;
    end if;
    execute replace(v_template, '__S__', v_schema);
    execute format('revoke all on function %I.create_referral_lead(uuid, text, text, text) from public, anon', v_schema);
    execute format('grant execute on function %I.create_referral_lead(uuid, text, text, text) to authenticated, service_role', v_schema);
  end loop;
end
$outer$;

notify pgrst, 'reload schema';
