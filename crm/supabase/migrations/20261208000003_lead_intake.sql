-- Dealer lead intake, step 1 of the dealer product: catch every lead a dealer's sources send.
--
-- * lead_intake_endpoints: one row per intake point (a dealer, or one source of theirs). Its secret
--   token is the last part of the URL the source posts to: /api/leads/intake/<token>
--   (crm/src/app/api/leads/intake/[token]/route.ts). Turning a row off stops that URL at once.
--   The token is stored as given because Settings shows the full URL to copy into the source.
-- * inbound_leads: every lead that arrived, one row per lead in the payload, parsed or not: the
--   format (adf / leadflow / text / unknown), the normalized fields, the raw payload (SSNs and
--   birth dates masked by the parser), the CRM lead it became and any error. A row with an error
--   and no lead is a lead nobody has been told about yet: the raw copy is there to fix it from.
--   `channel` says how it came: 'webhook' (the intake URL) or 'mailbox' (an ADF/LeadFlow email that
--   arrived in a synced Outlook mailbox, crm/src/lib/leads/intake.ts sweepMailboxLeads).
--   Resends (LeadFlow retries until it gets a 2xx; ADF status="resend") hit the unique index on
--   (endpoint_id, format, external_id) and are dropped; one email message is swept once.
--
-- Additive only. The demo schema gets the same two tables (empty), as in 20261204000002_training.sql.

create table if not exists public.lead_intake_endpoints (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 120),
  token text not null unique check (token ~ '^[A-Za-z0-9_-]{32,64}$'),
  active boolean not null default true,
  created_by text,
  created_at timestamptz not null default now()
);

create table if not exists public.inbound_leads (
  id uuid primary key default gen_random_uuid(),
  endpoint_id uuid references public.lead_intake_endpoints (id) on delete set null,
  channel text not null default 'webhook' check (channel in ('webhook', 'mailbox')),
  received_at timestamptz not null default now(),
  format text not null check (format in ('adf', 'leadflow', 'text', 'unknown')),
  external_id text check (char_length(external_id) <= 300),
  email_message_id uuid references public.email_messages (id) on delete set null,
  parsed jsonb,
  raw text not null default '' check (char_length(raw) <= 2000000),
  lead_id uuid references public.leads (id) on delete set null,
  error text check (char_length(error) <= 2000),
  processed_at timestamptz
);

create unique index if not exists inbound_leads_resend on public.inbound_leads (endpoint_id, format, external_id) nulls not distinct
  where external_id is not null;
create unique index if not exists inbound_leads_message on public.inbound_leads (email_message_id) where email_message_id is not null;
create index if not exists inbound_leads_received on public.inbound_leads (received_at desc);
create index if not exists inbound_leads_lead on public.inbound_leads (lead_id) where lead_id is not null;

alter table public.lead_intake_endpoints enable row level security;
drop policy if exists "crm team full access" on public.lead_intake_endpoints;
create policy "crm team full access" on public.lead_intake_endpoints for all to authenticated
  using ((select public.is_crm_user())) with check ((select public.is_crm_user()));

alter table public.inbound_leads enable row level security;
drop policy if exists "crm team full access" on public.inbound_leads;
create policy "crm team full access" on public.inbound_leads for all to authenticated
  using ((select public.is_crm_user())) with check ((select public.is_crm_user()));

-- Demo schema copy ----------------------------------------------------------------------------------
-- `like ... including all` copies columns, defaults, checks and indexes, not foreign keys: the demo
-- tables point at nothing, which is all the demo needs (it has no service key, so its intake URL
-- answers "not configured" and nothing is ever written here by a source).

do $$
begin
  if to_regnamespace('demo') is null then
    return;
  end if;
  if to_regclass('demo.lead_intake_endpoints') is null then
    execute 'create table demo.lead_intake_endpoints (like public.lead_intake_endpoints including all)';
    execute 'alter table demo.lead_intake_endpoints enable row level security';
    execute 'create policy "crm team full access" on demo.lead_intake_endpoints for all to authenticated using ((select demo.is_crm_user())) with check ((select demo.is_crm_user()))';
    execute 'grant select, insert, update, delete on demo.lead_intake_endpoints to authenticated';
  end if;
  if to_regclass('demo.inbound_leads') is null then
    execute 'create table demo.inbound_leads (like public.inbound_leads including all)';
    execute 'alter table demo.inbound_leads enable row level security';
    execute 'create policy "crm team full access" on demo.inbound_leads for all to authenticated using ((select demo.is_crm_user())) with check ((select demo.is_crm_user()))';
    execute 'grant select, insert, update, delete on demo.inbound_leads to authenticated';
  end if;
end $$;
