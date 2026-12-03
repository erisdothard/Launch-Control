-- Max's AI assistant reviews a draft batch through the CRM's MCP connection (Max, 2026-12-03: "my AI
-- assistant can't effectively go through the list of leads and rewrite the emails"). Migration
-- 20261117000003 lets an AI token update nothing but leads and reply drafts; this adds one more,
-- narrow exception:
--   * campaign_recipients: update a pending, unsent email of a campaign that is still a DRAFT, and
--     only its words and review state (subject_override, body_override, approved_at, approved_by,
--     redraft_requested_at, redraft_note). It can't move, skip, delete or send anyone, and nothing on
--     a scheduled, sending or paused campaign.
-- People's own sessions and the service role are unchanged (no client_id claim).
-- NOT APPLIED by the builder: the lead applies it. Until then the MCP write tools answer that the
-- CRM didn't allow the change, and nothing is written.

drop policy if exists "no ai update" on public.campaign_recipients;
create policy "no ai update" on public.campaign_recipients as restrictive for update to authenticated
  using (
    not public.is_ai_client()
    or (status = 'pending' and sent_at is null
        and exists (select 1 from public.email_campaigns c where c.id = campaign_id and c.status = 'draft')))
  with check (
    not public.is_ai_client()
    or (status = 'pending' and sent_at is null
        and exists (select 1 from public.email_campaigns c where c.id = campaign_id and c.status = 'draft')));

create or replace function public.campaign_recipient_ai_columns()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
declare
  allowed constant text[] := array['subject_override', 'body_override', 'approved_at', 'approved_by', 'redraft_requested_at', 'redraft_note'];
begin
  if public.is_ai_client() and (to_jsonb(new) - allowed) is distinct from (to_jsonb(old) - allowed) then
    raise exception 'The AI connection can only change an email''s words, its approval and rewrite requests';
  end if;
  return new;
end
$function$;

drop trigger if exists campaign_recipient_ai_columns on public.campaign_recipients;
create trigger campaign_recipient_ai_columns before update on public.campaign_recipients
  for each row execute function public.campaign_recipient_ai_columns();
