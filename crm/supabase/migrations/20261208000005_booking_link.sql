-- Dealer lead intake, step 3: a booking link, so a buyer picks a time to visit or test ride.
--
-- * lead_intake_endpoints gets the booking settings, edited in Settings > Lead intake beside Instant
--   reply (crm/src/lib/booking/slots.ts reads and checks them):
--     booking_enabled             "Booking link". On: the instant reply carries the lead's own link
--                                 (/book/<signed token>) as its next step, and the page takes bookings.
--     booking_hours               open hours per weekday, {"0": {"open":"09:00","close":"17:00"}, ...},
--                                 0 = Sunday, a missing day is closed; wall-clock times in booking_timezone
--     booking_slot_minutes        length of one visit
--     booking_days_ahead          slots run from today through this many days after today
--     booking_min_notice_minutes  no slot sooner than this from now
--     booking_timezone            IANA zone the hours are in (DST handled per slot)
--     booking_visit_types         what a buyer can pick, e.g. Visit, Test ride
--     booking_address             where the visit is, shown on the page and in the invite
-- * A booking is a calendar_events row (the team's calendar: it shows in Calendar, in Today's agenda
--   on the day, and on the lead page), marked by intake_endpoint_id, with the visit type and the name
--   and phone the buyer confirmed. The unique index below makes two bookings of the same start at the
--   same intake point impossible, whoever wins the race. Cancelling deletes the row; changing the
--   time moves it.
-- * booking_page_hits: one row per booking, change or cancel attempt, keyed by a hash of the link's
--   token, so one link can't hammer the page (crm/src/lib/booking/server.ts). Service role only.
--
-- Additive only. The demo schema gets the same columns and table (no foreign keys, as in
-- 20261208000003); the demo has no service key, so its booking pages say booking isn't available.

alter table public.lead_intake_endpoints
  add column if not exists booking_enabled boolean not null default false,
  add column if not exists booking_hours jsonb not null default '{"1":{"open":"09:00","close":"17:00"},"2":{"open":"09:00","close":"17:00"},"3":{"open":"09:00","close":"17:00"},"4":{"open":"09:00","close":"17:00"},"5":{"open":"09:00","close":"17:00"},"6":{"open":"09:00","close":"15:00"}}'::jsonb
    check (jsonb_typeof(booking_hours) = 'object'),
  add column if not exists booking_slot_minutes integer not null default 60 check (booking_slot_minutes between 10 and 240),
  add column if not exists booking_days_ahead integer not null default 14 check (booking_days_ahead between 1 and 60),
  add column if not exists booking_min_notice_minutes integer not null default 120 check (booking_min_notice_minutes between 0 and 20160),
  add column if not exists booking_timezone text not null default 'America/Chicago' check (char_length(booking_timezone) between 1 and 64),
  add column if not exists booking_visit_types text[] not null default array['Visit', 'Test ride']
    check (cardinality(booking_visit_types) between 1 and 6),
  add column if not exists booking_address text check (booking_address is null or char_length(booking_address) <= 300);

alter table public.calendar_events
  add column if not exists intake_endpoint_id uuid references public.lead_intake_endpoints (id) on delete set null,
  add column if not exists visit_type text check (visit_type is null or char_length(visit_type) <= 40),
  add column if not exists booked_name text check (booked_name is null or char_length(booked_name) <= 120),
  add column if not exists booked_phone text check (booked_phone is null or char_length(booked_phone) <= 40);

create unique index if not exists calendar_events_one_booking_per_slot on public.calendar_events (intake_endpoint_id, starts_at)
  where intake_endpoint_id is not null;
create index if not exists calendar_events_booking_lead on public.calendar_events (lead_id, intake_endpoint_id, starts_at)
  where intake_endpoint_id is not null;

create table if not exists public.booking_page_hits (
  id bigint generated always as identity primary key,
  key text not null check (key ~ '^[0-9a-f]{64}$'),
  at timestamptz not null default now()
);
create index if not exists booking_page_hits_key_at on public.booking_page_hits (key, at desc);
-- No policies: only the service role (the booking page's server) reads or writes it.
alter table public.booking_page_hits enable row level security;

-- Demo schema copy ----------------------------------------------------------------------------------

do $$
begin
  if to_regnamespace('demo') is null then
    return;
  end if;
  if to_regclass('demo.lead_intake_endpoints') is not null then
    execute 'alter table demo.lead_intake_endpoints add column if not exists booking_enabled boolean not null default false';
    execute $q$alter table demo.lead_intake_endpoints add column if not exists booking_hours jsonb not null default '{"1":{"open":"09:00","close":"17:00"},"2":{"open":"09:00","close":"17:00"},"3":{"open":"09:00","close":"17:00"},"4":{"open":"09:00","close":"17:00"},"5":{"open":"09:00","close":"17:00"},"6":{"open":"09:00","close":"15:00"}}'::jsonb check (jsonb_typeof(booking_hours) = 'object')$q$;
    execute 'alter table demo.lead_intake_endpoints add column if not exists booking_slot_minutes integer not null default 60 check (booking_slot_minutes between 10 and 240)';
    execute 'alter table demo.lead_intake_endpoints add column if not exists booking_days_ahead integer not null default 14 check (booking_days_ahead between 1 and 60)';
    execute 'alter table demo.lead_intake_endpoints add column if not exists booking_min_notice_minutes integer not null default 120 check (booking_min_notice_minutes between 0 and 20160)';
    execute 'alter table demo.lead_intake_endpoints add column if not exists booking_timezone text not null default ''America/Chicago'' check (char_length(booking_timezone) between 1 and 64)';
    execute 'alter table demo.lead_intake_endpoints add column if not exists booking_visit_types text[] not null default array[''Visit'', ''Test ride''] check (cardinality(booking_visit_types) between 1 and 6)';
    execute 'alter table demo.lead_intake_endpoints add column if not exists booking_address text check (booking_address is null or char_length(booking_address) <= 300)';
  end if;
  if to_regclass('demo.calendar_events') is not null then
    execute 'alter table demo.calendar_events add column if not exists intake_endpoint_id uuid';
    execute 'alter table demo.calendar_events add column if not exists visit_type text check (visit_type is null or char_length(visit_type) <= 40)';
    execute 'alter table demo.calendar_events add column if not exists booked_name text check (booked_name is null or char_length(booked_name) <= 120)';
    execute 'alter table demo.calendar_events add column if not exists booked_phone text check (booked_phone is null or char_length(booked_phone) <= 40)';
    execute 'create unique index if not exists calendar_events_one_booking_per_slot on demo.calendar_events (intake_endpoint_id, starts_at) where intake_endpoint_id is not null';
    execute 'create index if not exists calendar_events_booking_lead on demo.calendar_events (lead_id, intake_endpoint_id, starts_at) where intake_endpoint_id is not null';
  end if;
  if to_regclass('demo.booking_page_hits') is null then
    execute 'create table demo.booking_page_hits (like public.booking_page_hits including all)';
    execute 'alter table demo.booking_page_hits enable row level security';
  end if;
end $$;
