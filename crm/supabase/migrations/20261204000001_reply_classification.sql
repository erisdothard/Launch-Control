-- Reply management (Max's Explee list, section 8; docs/plans/2026-12-max-explee-list.md, Phase 2).
--
-- Every reply a lead sends is labelled by the worker (tools/leadgen/leadgen/replies.py) with one of
-- the categories below, a one-line reason and a suggested next step. A person can change the label
-- in one click (Inbox and the lead page). Both go through apply_reply_category(), so what a label
-- does to the lead is written once, here:
--
--   unsubscribe            do not contact, sequence stopped, address suppressed (as the opt-out trigger does)
--   not_interested         lost ("Said not interested"), sequence stopped; never emailed cold again
--                          (send_block_reason already blocks cold sends to anyone who replied)
--   out_of_office,         not a reply: the lead goes back to waiting on them and the follow-ups carry
--   auto_reply             on, after the return date when one is given
--   later                  "Gone quiet" until the date they gave (default 3 months), with a task that day
--   interested, pricing    the pipeline: an Inquiry deal (unless one is open) and a task with the next step
--   more_info, referral,   a task with the next step, no deal (not every question is a buyer)
--   objection
--   existing_relationship  a task, and a suppression_list entry (existing_relationship) so cold outreach stops
--
-- Any genuine reply (everything but the auto-replies) holds the automated follow-ups: the lead waits
-- on us (awaiting = 'us', which queue_follow_ups never picks) until a person answers.
--
-- Conservative on purpose (Explee calls replies "hot" that aren't): the model's own label and reason
-- are kept even after a person changes the label, the worker never relabels a reply a person set, and
-- a label only changes the lead when the reply is still the latest word (nothing we sent after it).
-- Labels never send anything. Changing a label away from "unsubscribe" does not lift do-not-contact:
-- a person does that on the lead page, on purpose.
--
-- Additive: new nullable columns, a new function, an index. Mirrored in the demo schema.

alter table public.email_messages add column if not exists reply_category text
  check (reply_category is null or reply_category in (
    'interested', 'more_info', 'pricing', 'objection', 'referral', 'later', 'existing_relationship',
    'not_interested', 'unsubscribe', 'out_of_office', 'auto_reply'));
alter table public.email_messages add column if not exists reply_ai_category text;
alter table public.email_messages add column if not exists reply_reason text
  check (reply_reason is null or char_length(reply_reason) <= 300);
alter table public.email_messages add column if not exists reply_next_step text
  check (reply_next_step is null or char_length(reply_next_step) <= 300);
alter table public.email_messages add column if not exists reply_follow_up_on date;
alter table public.email_messages add column if not exists reply_classified_at timestamptz;
-- 'ai' or the email of the person who set the label.
alter table public.email_messages add column if not exists reply_classified_by text;

create index if not exists email_messages_unclassified_idx on public.email_messages (created_at)
  where direction = 'in' and lead_id is not null and reply_category is null;

-- What a label created, so changing the label can take it back.
alter table public.deals add column if not exists source_message_id uuid;
alter table public.tasks add column if not exists source_message_id uuid;

-- Demo schema copies -------------------------------------------------------------------------------

do $$
begin
  if to_regclass('demo.email_messages') is not null then
    execute 'alter table demo.email_messages add column if not exists reply_category text check (reply_category is null or reply_category in (''interested'', ''more_info'', ''pricing'', ''objection'', ''referral'', ''later'', ''existing_relationship'', ''not_interested'', ''unsubscribe'', ''out_of_office'', ''auto_reply''))';
    execute 'alter table demo.email_messages add column if not exists reply_ai_category text';
    execute 'alter table demo.email_messages add column if not exists reply_reason text check (reply_reason is null or char_length(reply_reason) <= 300)';
    execute 'alter table demo.email_messages add column if not exists reply_next_step text check (reply_next_step is null or char_length(reply_next_step) <= 300)';
    execute 'alter table demo.email_messages add column if not exists reply_follow_up_on date';
    execute 'alter table demo.email_messages add column if not exists reply_classified_at timestamptz';
    execute 'alter table demo.email_messages add column if not exists reply_classified_by text';
  end if;
  if to_regclass('demo.deals') is not null then
    execute 'alter table demo.deals add column if not exists source_message_id uuid';
  end if;
  if to_regclass('demo.tasks') is not null then
    execute 'alter table demo.tasks add column if not exists source_message_id uuid';
  end if;
end $$;

-- The one place a label acts ----------------------------------------------------------------------
-- Written once as a template and created in each schema (public, and demo when it exists), so the
-- client demo's "change label" does the same thing against demo data. Security invoker: the team's
-- RLS and the worker's service role both already have every table it touches.

do $outer$
declare
  v_schema text;
  v_template constant text := $tpl$
create or replace function __S__.apply_reply_category(
  p_message_id uuid,
  p_category text,
  p_reason text default '',
  p_next_step text default '',
  p_follow_up_on date default null,
  p_by text default 'ai'
)
 returns text
 language plpgsql
 set search_path to ''
as $fn$
declare
  m record;
  l record;
  v_by text := coalesce(nullif(btrim(p_by), ''), 'ai');
  v_person boolean := coalesce(nullif(btrim(p_by), ''), 'ai') <> 'ai';
  v_old text;
  v_today date := public.team_today();
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
  v_step text := left(btrim(coalesce(p_next_step, '')), 300);
  v_label text;
  v_auto boolean := p_category in ('out_of_office', 'auto_reply');
  v_pipeline boolean := p_category in ('interested', 'pricing');
  v_newer_out boolean;
  v_newer_in boolean;
  v_prev_reply timestamptz;
  v_last_out timestamptz;
  v_sent integer;
  v_status text;
  v_due date;
  v_from text;
  v_company text;
  v_done text := 'labelled';
begin
  if p_category is null or p_category not in (
    'interested', 'more_info', 'pricing', 'objection', 'referral', 'later', 'existing_relationship',
    'not_interested', 'unsubscribe', 'out_of_office', 'auto_reply') then
    raise exception 'Unknown reply category: %', p_category;
  end if;

  select * into m from __S__.email_messages where id = p_message_id for update;
  if not found then raise exception 'No such message'; end if;
  if m.direction <> 'in' then raise exception 'Only a message they sent us can be labelled'; end if;
  -- The worker labels each reply once and never over a person's label.
  if not v_person and m.reply_category is not null then return 'already labelled'; end if;
  v_old := m.reply_category;

  v_label := case p_category
    when 'interested' then 'Interested' when 'more_info' then 'Wants more information'
    when 'pricing' then 'Asked about pricing' when 'objection' then 'Raised a concern'
    when 'referral' then 'Pointed us to someone else' when 'later' then 'Interested later'
    when 'existing_relationship' then 'Already works with us' when 'not_interested' then 'Not interested'
    when 'unsubscribe' then 'Asked not to be contacted' when 'out_of_office' then 'Out of office'
    else 'Automatic reply' end;
  if v_step = '' then
    v_step := case p_category
      when 'interested' then 'Reply and offer a call'
      when 'more_info' then 'Send them the details they asked for'
      when 'pricing' then 'Answer their pricing question'
      when 'objection' then 'Answer their concern'
      when 'referral' then 'Get in touch with the person they named'
      when 'later' then 'Follow up when they said'
      when 'existing_relationship' then 'Reply personally; no cold outreach'
      when 'not_interested' then 'Leave them alone'
      when 'unsubscribe' then 'Leave them alone'
      else 'Nothing: the follow-ups carry on' end;
  end if;

  update __S__.email_messages set
    reply_category = p_category,
    reply_ai_category = case when v_person then reply_ai_category else p_category end,
    reply_reason = case when v_person and v_reason = '' then reply_reason else nullif(v_reason, '') end,
    reply_next_step = v_step,
    reply_follow_up_on = case when v_person and p_follow_up_on is null then reply_follow_up_on else p_follow_up_on end,
    reply_classified_at = now(),
    reply_classified_by = v_by
    where id = m.id;
  p_follow_up_on := coalesce(p_follow_up_on, case when v_person then m.reply_follow_up_on end);

  if m.lead_id is null then return v_done; end if;
  select * into l from __S__.leads where id = m.lead_id for update;
  if not found then return v_done; end if;

  v_newer_out := exists (select 1 from __S__.email_messages o
    where o.lead_id = m.lead_id and o.direction = 'out' and o.status = 'sent' and o.created_at > m.created_at);
  v_newer_in := exists (select 1 from __S__.email_messages o
    where o.lead_id = m.lead_id and o.direction = 'in' and o.created_at > m.created_at
      and coalesce(o.reply_category, '') not in ('out_of_office', 'auto_reply')
      and not public.is_auto_reply_subject(o.subject));
  -- The worker only acts on the latest word; an older reply someone already answered is just labelled.
  if not v_person and (v_newer_out or v_newer_in) then return v_done; end if;

  -- Take back what an earlier label made, before acting on the new one.
  if v_old is not null and v_old <> p_category then
    delete from __S__.tasks where source_message_id = m.id and not done;
    delete from __S__.deals where source_message_id = m.id and stage = 'inquiry';
    delete from __S__.suppression_list where created_by = 'reply:' || m.id::text;
  end if;

  insert into __S__.activity_log (entity_type, entity_id, entity_label, action, detail)
    values ('lead', l.id::text, coalesce(l.business_name, ''), 'updated',
      left(format('Reply labelled "%s" by %s%s', v_label, case when v_person then v_by else 'the AI' end,
        case when v_reason <> '' then ': ' || v_reason else '' end), 500));

  if p_category = 'unsubscribe' then
    update __S__.leads set
      do_not_contact = true, awaiting = null,
      status = case when status = 'converted' then status else 'lost' end,
      status_reason = 'Asked not to be contacted',
      follow_up_on = null, follow_up_soft = false, next_action = ''
      where id = l.id;
    update __S__.email_drafts set status = 'discarded', updated_at = now()
      where lead_id = l.id and status = 'pending';
    v_from := lower(btrim(coalesce(m.from_address, '')));
    if v_from ~ '^[^@\s<>,]+@[^@\s<>,]+$' then
      insert into __S__.email_suppressions (email, reason) values (v_from, 'opt_out') on conflict (email) do nothing;
    end if;
    return 'do not contact';
  end if;

  if p_category = 'not_interested' then
    update __S__.leads set
      awaiting = null,
      status = case when status = 'converted' then status else 'lost' end,
      status_reason = case when status = 'converted' then status_reason else 'Said not interested' end,
      follow_up_on = null, follow_up_soft = false, next_action = v_step
      where id = l.id;
    update __S__.email_drafts set status = 'discarded', updated_at = now()
      where lead_id = l.id and kind = 'follow_up' and status = 'pending';
    return 'sequence stopped';
  end if;

  if v_auto then
    if v_newer_out then return v_done; end if;
    if l.awaiting = 'us' and l.last_reply_at is not distinct from m.created_at then
      -- The sync counted this as a reply (its subject didn't look automatic). Put the lead back.
      select max(o.created_at) into v_prev_reply from __S__.email_messages o
        where o.lead_id = l.id and o.direction = 'in' and o.created_at < m.created_at
          and coalesce(o.reply_category, '') not in ('out_of_office', 'auto_reply')
          and not public.is_auto_reply_subject(o.subject);
      select max(o.created_at) into v_last_out from __S__.email_messages o
        where o.lead_id = l.id and o.direction = 'out' and o.status = 'sent';
      select count(*) into v_sent from __S__.email_drafts d
        where d.lead_id = l.id and d.kind = 'follow_up' and d.status = 'sent'
          and d.sent_at > coalesce(v_prev_reply, '-infinity'::timestamptz);
      update __S__.leads set
        awaiting = 'them',
        last_reply_at = v_prev_reply,
        status = case when status = 'replied' and v_prev_reply is null then 'contacted' else status end,
        status_reason = case when status = 'replied' and v_prev_reply is null then 'First email sent' else status_reason end,
        follow_up_count = v_sent,
        follow_up_on = greatest(v_today,
          coalesce((v_last_out at time zone 'America/Chicago')::date + 7, v_today),
          coalesce(p_follow_up_on + 1, v_today)),
        follow_up_soft = false,
        next_action = 'Follow up if no reply'
        where id = l.id;
      if to_regclass('__S__.outcomes') is not null then
        execute 'delete from __S__.outcomes where event = ''replied'' and meta->>''message_id'' = $1' using m.id::text;
      end if;
      return 'not a reply: follow-ups carry on';
    end if;
    if l.awaiting = 'them' and p_follow_up_on is not null and l.status in ('contacted', 'replied') then
      update __S__.leads set follow_up_on = greatest(coalesce(follow_up_on, v_today), p_follow_up_on + 1)
        where id = l.id;
      return 'follow-up moved past their return';
    end if;
    return v_done;
  end if;

  -- A genuine reply. A lead marked do-not-contact stays that way: label only.
  if l.do_not_contact then return 'labelled (lead is on do not contact)'; end if;

  -- Hold the automated follow-ups until a person answers.
  if not v_newer_out then
    update __S__.leads set
      awaiting = 'us',
      last_reply_at = greatest(coalesce(last_reply_at, m.created_at), m.created_at),
      status = case when status in ('new', 'contacted', 'lost', 'nurture') then 'replied' else status end,
      status_reason = case when status in ('new', 'contacted', 'lost', 'nurture') then 'They replied' else status_reason end,
      follow_up_soft = false
      where id = l.id;
    update __S__.email_drafts set status = 'discarded', updated_at = now()
      where lead_id = l.id and kind = 'follow_up' and status = 'pending';
  end if;
  select status into v_status from __S__.leads where id = l.id;

  v_due := coalesce(p_follow_up_on, v_today);
  if p_category = 'later' then
    v_due := coalesce(p_follow_up_on, v_today + 90);
    update __S__.leads set
      status = case when status in ('new', 'contacted', 'replied', 'lost', 'nurture') then 'nurture' else status end,
      status_reason = case when status in ('new', 'contacted', 'replied', 'lost', 'nurture') then 'Asked to talk later' else status_reason end,
      follow_up_on = v_due, follow_up_soft = false, next_action = v_step
      where id = l.id;
    v_done := 'follow-up set';
  elsif v_pipeline then
    if v_status <> 'converted' and not exists (
      select 1 from __S__.deals d where d.from_lead_id = l.id and d.stage not in ('won', 'lost')) then
      insert into __S__.deals (business_name, value, stage, notes, from_lead_id, source_message_id)
        values (coalesce(nullif(btrim(l.business_name), ''), m.from_address), 0, 'inquiry',
                left(v_label || case when v_reason <> '' then ': ' || v_reason else '' end, 1000), l.id, m.id);
      -- Opening a deal marks the lead "proposal" (stamp_lead_from_deal); a reply is not a proposal yet.
      update __S__.leads set
        status = case when v_status in ('new', 'contacted', 'replied', 'lost', 'nurture') then 'replied' else v_status end,
        status_reason = v_label
        where id = l.id;
      v_done := 'added to the pipeline';
    else
      update __S__.leads set status_reason = v_label where id = l.id and status = 'replied';
      v_done := 'pipeline updated';
    end if;
    update __S__.leads set next_action = v_step, follow_up_on = case when p_follow_up_on is not null then p_follow_up_on else follow_up_on end
      where id = l.id;
  else
    -- more_info, referral, objection, existing_relationship: a task, no deal
    update __S__.leads set next_action = v_step where id = l.id;
    if p_category = 'existing_relationship' then
      v_company := btrim(coalesce(l.business_name, ''));
      v_from := lower(btrim(coalesce(m.from_address, '')));
      begin
        if public.norm_company(v_company) is not null then
          insert into __S__.suppression_list (kind, value, label, category, note, source, created_by)
            values ('company', v_company, v_company, 'existing_relationship',
                    'From a reply: ' || left(coalesce(nullif(v_reason, ''), v_label), 300), 'manual', 'reply:' || m.id::text)
            on conflict (kind, value) do nothing;
        elsif v_from ~ '^[^@\s<>,]+@[^@\s<>,]+\.[^@\s<>,]+$' then
          insert into __S__.suppression_list (kind, value, label, category, note, source, created_by)
            values ('email', v_from, v_from, 'existing_relationship',
                    'From a reply: ' || left(coalesce(nullif(v_reason, ''), v_label), 300), 'manual', 'reply:' || m.id::text)
            on conflict (kind, value) do nothing;
        end if;
      exception when others then
        -- A name the list refuses must not stop the label.
        null;
      end;
      v_done := 'cold outreach stopped';
    end if;
  end if;

  if not exists (select 1 from __S__.tasks t where t.source_message_id = m.id and not t.done) then
    insert into __S__.tasks (title, due_date, done, related_type, related_id, related_label, source_message_id)
      values (left(v_step, 200), v_due, false, 'lead', l.id, coalesce(l.business_name, ''), m.id);
  end if;
  return v_done;
end
$fn$;
$tpl$;
begin
  foreach v_schema in array array['public', 'demo'] loop
    if to_regnamespace(v_schema) is null or to_regclass(v_schema || '.email_messages') is null then
      continue;
    end if;
    execute replace(v_template, '__S__', v_schema);
    execute format('revoke all on function %I.apply_reply_category(uuid, text, text, text, date, text) from public, anon', v_schema);
    execute format('grant execute on function %I.apply_reply_category(uuid, text, text, text, date, text) to authenticated, service_role', v_schema);
  end loop;
end
$outer$;
