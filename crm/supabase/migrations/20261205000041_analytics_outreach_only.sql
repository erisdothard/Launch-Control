-- Analytics honesty (review of 2026-12-04): the positive reply rate divided by everyone the CRM had
-- emailed, and that included people who wrote to us first and got an answer by hand. Answering an
-- inquiry is not outreach, so those people made the rate read lower than the outreach really did.
--
-- analytics_lead_outreach gains one column, at the end (existing columns keep their order and
-- meaning, so the page works before and after this is applied):
--
--   we_wrote_first   true when our first sent email to the lead came before anything they sent us
--                    and the lead did not come in through the website's inquiry form
--                    (leads.source = 'Website', WEBSITE_LEAD_SOURCE in src/lib/store/types.ts; a
--                    node test compares the two). The page counts the positive reply rate, and the
--                    Emailed and Positive columns of its tables, over these leads only.
--
-- A campaign's first email, a first email written by hand and their follow-ups all count: the rule
-- is who wrote first, not which button sent it. Read only; nothing about sending changes. Same view
-- in the demo schema. Safe to re-run.

do $outer$
declare
  v_schema text;
  v_template text := $tpl$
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
), heard as (
  -- The first thing each lead ever sent us, whatever it was.
  select m.lead_id, min(m.created_at) as first_in_at
  from __S__.email_messages m
  where m.lead_id is not null and m.direction = 'in'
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
       r.first_reply_at,
       (s.first_sent_at is not null
        and (h.first_in_at is null or s.first_sent_at < h.first_in_at)
        and coalesce(l.source, '') <> 'Website') as we_wrote_first
from sent s
full outer join failed f on f.lead_id = s.lead_id
left join replies r on r.lead_id = s.lead_id
left join heard h on h.lead_id = s.lead_id
left join __S__.leads l on l.id = coalesce(s.lead_id, f.lead_id);

revoke all on __S__.analytics_lead_outreach from public, anon;
grant select on __S__.analytics_lead_outreach to authenticated, service_role;
$tpl$;
begin
  foreach v_schema in array array['public', 'demo'] loop
    if to_regnamespace(v_schema) is null
       or to_regclass(v_schema || '.leads') is null
       or to_regclass(v_schema || '.email_messages') is null
       or to_regclass(v_schema || '.analytics_lead_outreach') is null then
      continue;
    end if;
    execute replace(v_template, '__S__', v_schema);
  end loop;
end
$outer$;

notify pgrst, 'reload schema';
