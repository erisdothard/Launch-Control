-- Dealer lead intake, step 4: two-way texting through Twilio. Built OFF: nothing is sent until an
-- intake point's Texting switch is on, which Settings refuses until the server has Twilio keys and
-- the point has a registered (A2P 10DLC) from number and its privacy and SMS terms pages.
--
-- * lead_intake_endpoints gets the texting settings (Settings > Lead intake > Texting):
--     sms_enabled                "Texting". Off (the default): no text is ever sent for this dealer.
--     twilio_subaccount_sid      the dealer's Twilio subaccount (AC...), when they have one; texts
--                                are sent under it with the main account's keys. Null: main account.
--     sms_from_number            the dealer's registered number, E.164 (+16155550100)
--     sms_messaging_service_sid  the Messaging Service (MG...) tied to the dealer's A2P campaign;
--                                when set, texts are sent through it
--     sms_privacy_url, sms_terms_url  the dealer's Privacy Policy and SMS Terms pages, linked from the
--                                consent wording (carriers reject campaigns without them)
--   Auth tokens are never stored here: TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN are server env vars,
--   and a subaccount's token is read from the Twilio API when a webhook needs checking.
-- * sms_messages: every text in or out, on the lead it belongs to (matched by phone). `kind` says who
--   wrote it: automated (instant reply), manual (a person on the lead page), confirmation (the one
--   reply to an opt-out word), help (the reply to HELP), inbound. Twilio's status callbacks update
--   status and error by provider_sid. crm/src/lib/sms/send.ts writes it.
-- * sms_consent: who agreed to texts from which dealer, with the proof a dealer has to keep: when,
--   how (source), the exact wording shown, the IP address. One live (unrevoked) row per phone and
--   intake point. An opt-out word revokes it at once (revoked_at, revoked_word) and the row stays:
--   the record is the evidence. endpoint_id null = consent given to this company's own forms.
--
-- Additive only. The demo schema gets the same columns and tables (no foreign keys, as in
-- 20261208000003); the demo never sends a text.

alter table public.lead_intake_endpoints
  add column if not exists sms_enabled boolean not null default false,
  add column if not exists twilio_subaccount_sid text check (twilio_subaccount_sid is null or twilio_subaccount_sid ~ '^AC[0-9a-f]{32}$'),
  add column if not exists sms_from_number text check (sms_from_number is null or sms_from_number ~ '^\+1[2-9][0-9]{9}$'),
  add column if not exists sms_messaging_service_sid text check (sms_messaging_service_sid is null or sms_messaging_service_sid ~ '^MG[0-9a-f]{32}$'),
  add column if not exists sms_privacy_url text check (sms_privacy_url is null or (sms_privacy_url ~ '^https://' and char_length(sms_privacy_url) <= 500)),
  add column if not exists sms_terms_url text check (sms_terms_url is null or (sms_terms_url ~ '^https://' and char_length(sms_terms_url) <= 500));

create table if not exists public.sms_messages (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads (id) on delete set null,
  endpoint_id uuid references public.lead_intake_endpoints (id) on delete set null,
  direction text not null check (direction in ('in', 'out')),
  kind text not null check (kind in ('automated', 'manual', 'confirmation', 'help', 'inbound')),
  from_number text not null check (char_length(from_number) <= 40),
  to_number text not null check (char_length(to_number) <= 40),
  body text not null default '' check (char_length(body) <= 2000),
  provider_sid text check (provider_sid is null or char_length(provider_sid) <= 64),
  status text not null default 'queued' check (char_length(status) <= 40),
  error text check (error is null or char_length(error) <= 1000),
  sent_by text check (sent_by is null or char_length(sent_by) <= 320),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists sms_messages_provider_sid on public.sms_messages (provider_sid) where provider_sid is not null;
create index if not exists sms_messages_lead on public.sms_messages (lead_id, created_at) where lead_id is not null;
-- The 3-a-day cap and "first text from this dealer" both read recent texts to one number.
create index if not exists sms_messages_to_recent on public.sms_messages (to_number, created_at desc) where direction = 'out';
create index if not exists sms_messages_from_recent on public.sms_messages (from_number, created_at desc) where direction = 'in';

create table if not exists public.sms_consent (
  id uuid primary key default gen_random_uuid(),
  phone text not null check (phone ~ '^\+1[2-9][0-9]{9}$'),
  endpoint_id uuid references public.lead_intake_endpoints (id) on delete set null,
  lead_id uuid references public.leads (id) on delete set null,
  consented_at timestamptz not null default now(),
  source text not null check (source in ('web_form', 'booking_page', 'lead_source', 'texted_first', 'inquiry_api')),
  wording text not null check (char_length(btrim(wording)) between 1 and 2000),
  form_version text check (form_version is null or char_length(form_version) <= 80),
  ip text check (ip is null or char_length(ip) <= 64),
  revoked_at timestamptz,
  revoked_word text check (revoked_word is null or char_length(revoked_word) <= 160)
);

create unique index if not exists sms_consent_one_live on public.sms_consent (phone, endpoint_id) nulls not distinct where revoked_at is null;
create index if not exists sms_consent_phone on public.sms_consent (phone, consented_at desc);

alter table public.sms_messages enable row level security;
drop policy if exists "crm team full access" on public.sms_messages;
create policy "crm team full access" on public.sms_messages for all to authenticated
  using ((select public.is_crm_user())) with check ((select public.is_crm_user()));

-- Consent is evidence: the team can read it; only the server (service role) writes or revokes it.
alter table public.sms_consent enable row level security;
drop policy if exists "crm team reads consent" on public.sms_consent;
create policy "crm team reads consent" on public.sms_consent for select to authenticated
  using ((select public.is_crm_user()));

-- Demo schema copy ----------------------------------------------------------------------------------

do $$
begin
  if to_regnamespace('demo') is null then
    return;
  end if;
  if to_regclass('demo.lead_intake_endpoints') is not null then
    execute 'alter table demo.lead_intake_endpoints add column if not exists sms_enabled boolean not null default false';
    execute $q$alter table demo.lead_intake_endpoints add column if not exists twilio_subaccount_sid text check (twilio_subaccount_sid is null or twilio_subaccount_sid ~ '^AC[0-9a-f]{32}$')$q$;
    execute $q$alter table demo.lead_intake_endpoints add column if not exists sms_from_number text check (sms_from_number is null or sms_from_number ~ '^\+1[2-9][0-9]{9}$')$q$;
    execute $q$alter table demo.lead_intake_endpoints add column if not exists sms_messaging_service_sid text check (sms_messaging_service_sid is null or sms_messaging_service_sid ~ '^MG[0-9a-f]{32}$')$q$;
    execute $q$alter table demo.lead_intake_endpoints add column if not exists sms_privacy_url text check (sms_privacy_url is null or (sms_privacy_url ~ '^https://' and char_length(sms_privacy_url) <= 500))$q$;
    execute $q$alter table demo.lead_intake_endpoints add column if not exists sms_terms_url text check (sms_terms_url is null or (sms_terms_url ~ '^https://' and char_length(sms_terms_url) <= 500))$q$;
  end if;
  if to_regclass('demo.sms_messages') is null then
    execute 'create table demo.sms_messages (like public.sms_messages including all)';
    execute 'alter table demo.sms_messages enable row level security';
    execute 'create policy "crm team full access" on demo.sms_messages for all to authenticated using ((select demo.is_crm_user())) with check ((select demo.is_crm_user()))';
    execute 'grant select, insert, update, delete on demo.sms_messages to authenticated';
  end if;
  if to_regclass('demo.sms_consent') is null then
    execute 'create table demo.sms_consent (like public.sms_consent including all)';
    execute 'alter table demo.sms_consent enable row level security';
    execute 'create policy "crm team reads consent" on demo.sms_consent for select to authenticated using ((select demo.is_crm_user()))';
    execute 'grant select on demo.sms_consent to authenticated';
  end if;
end $$;
