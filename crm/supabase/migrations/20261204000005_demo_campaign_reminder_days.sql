-- The demo copy of email_campaigns never got follow_up_reminder_days (20261117000001 added it to
-- public only), so every Campaigns page crashed on the client demo.
alter table demo.email_campaigns add column if not exists follow_up_reminder_days integer;
