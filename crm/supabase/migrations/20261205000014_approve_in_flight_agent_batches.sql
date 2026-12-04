-- Goes with the sender's new approval check (send-campaigns/route.ts): an email on a batch the AI
-- wrote is only sent when a person approved it.
--
-- Per-email approval arrived on 2026-12-03 (20261203000001). An AI batch a person released BEFORE
-- that was released whole, with no approval stamp on any row. Without this, the new check would
-- take every email still queued on those batches off the queue. A person did release them, so the
-- emails still queued on such a batch are stamped as approved, marked with who and why.
--
-- Only batches with no approval stamp on ANY row are touched: a batch released since 2026-12-03
-- always has stamps (only approved emails can be released), so an unapproved email on one of those
-- is never stamped here. Drafts are never touched.
--
-- Skip this file to have the sender take those older queued emails off instead (each is marked
-- "Not approved" and nothing is sent to them).

update public.campaign_recipients cr
   set approved_at = now(), approved_by = 'released before per-email approval'
 where cr.status = 'pending'
   and cr.sent_at is null
   and cr.approved_at is null
   and exists (
     select 1 from public.email_campaigns c
      where c.id = cr.campaign_id
        and c.created_by like 'agent:%'
        and c.status in ('scheduled', 'sending', 'paused'))
   and not exists (
     select 1 from public.campaign_recipients x
      where x.campaign_id = cr.campaign_id and x.approved_at is not null);
