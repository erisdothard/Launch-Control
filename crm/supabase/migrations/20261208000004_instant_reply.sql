-- Dealer lead intake, step 2: an instant first reply to every new dealer lead.
--
-- * lead_intake_endpoints gets the reply settings, edited in Settings > Lead intake:
--     auto_reply       "Instant reply". On: the reply is written and sent at once. Off (the
--                      default): the reply is written and waits as a pending draft in Today.
--     dealer_name      who the reply speaks for; it signs as "<dealer> team" and its automated-
--                      assistant line names the dealer. No name, no reply (not even a draft).
--     send_account_id  the connected address it is sent from.
--     reply_note       the dealer's own instructions for the writer: hours, address, who to ask for.
--   crm/src/lib/leads/instantReply.ts reads them after a new lead is saved
--   (crm/src/lib/leads/intake.ts ingestLead, from the intake URL and the mailbox sweep).
-- * inbound_leads records what happened to the reply, one per arrival:
--     reply_status     sending (claimed, in progress) / sent / drafted / skipped / failed
--     reply_detail     why it was drafted, skipped or failed, in words a person can act on
--     replied_at, reply_message_id (email_messages), reply_draft_id (email_drafts)
--   The partial unique index on lead_id makes a second automatic reply to the same lead impossible,
--   whichever arrival tries it.
--
-- Additive only. The demo schema gets the same columns (no foreign keys, as in 20261208000003).

alter table public.lead_intake_endpoints
  add column if not exists auto_reply boolean not null default false,
  add column if not exists dealer_name text check (dealer_name is null or char_length(btrim(dealer_name)) between 1 and 120),
  add column if not exists send_account_id uuid references public.email_accounts (id) on delete set null,
  add column if not exists reply_note text check (reply_note is null or char_length(reply_note) <= 1000);

alter table public.inbound_leads
  add column if not exists reply_status text check (reply_status in ('sending', 'sent', 'drafted', 'skipped', 'failed')),
  add column if not exists reply_detail text check (char_length(reply_detail) <= 1000),
  add column if not exists replied_at timestamptz,
  add column if not exists reply_message_id uuid references public.email_messages (id) on delete set null,
  add column if not exists reply_draft_id uuid references public.email_drafts (id) on delete set null;

create unique index if not exists inbound_leads_one_reply on public.inbound_leads (lead_id)
  where lead_id is not null and reply_status in ('sending', 'sent', 'drafted');

-- Demo schema copy ----------------------------------------------------------------------------------

do $$
begin
  if to_regnamespace('demo') is null then
    return;
  end if;
  if to_regclass('demo.lead_intake_endpoints') is not null then
    execute 'alter table demo.lead_intake_endpoints add column if not exists auto_reply boolean not null default false';
    execute 'alter table demo.lead_intake_endpoints add column if not exists dealer_name text check (dealer_name is null or char_length(btrim(dealer_name)) between 1 and 120)';
    execute 'alter table demo.lead_intake_endpoints add column if not exists send_account_id uuid';
    execute 'alter table demo.lead_intake_endpoints add column if not exists reply_note text check (reply_note is null or char_length(reply_note) <= 1000)';
  end if;
  if to_regclass('demo.inbound_leads') is not null then
    execute 'alter table demo.inbound_leads add column if not exists reply_status text check (reply_status in (''sending'', ''sent'', ''drafted'', ''skipped'', ''failed''))';
    execute 'alter table demo.inbound_leads add column if not exists reply_detail text check (char_length(reply_detail) <= 1000)';
    execute 'alter table demo.inbound_leads add column if not exists replied_at timestamptz';
    execute 'alter table demo.inbound_leads add column if not exists reply_message_id uuid';
    execute 'alter table demo.inbound_leads add column if not exists reply_draft_id uuid';
    execute 'create unique index if not exists inbound_leads_one_reply on demo.inbound_leads (lead_id) where lead_id is not null and reply_status in (''sending'', ''sent'', ''drafted'')';
  end if;
end $$;
