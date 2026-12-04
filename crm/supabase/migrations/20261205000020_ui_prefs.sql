-- Per-person interface choices (Max's Nov 25 list, section 10: the Main / Setup menu and the setup
-- checklist). One jsonb object per CRM user; null means nothing chosen, which is today's menu.
--
--   { "nav": "classic" | "setup",
--     "onboarding": { "skipped": ["suppression"], "reviewed": ["sending"] } }
--
-- * nav: which menu layout this person uses. Absent or "classic" is the current sidebar. Nobody's
--   menu changes until they turn the new one on in Settings (or preview it with ?nav=setup, which
--   is a cookie in their own browser and never touches this column).
-- * onboarding: checklist steps this person set aside, and steps they say they have looked over.
--   The rest of the checklist is worked out from live data and stored nowhere.
--
-- The CRM reads and writes this with the service role (crm_users has no policies), parses it
-- defensively (crm/src/lib/prefs/uiPrefs.ts) and treats a missing column as "nothing chosen", so
-- the code is safe to deploy before or after this is applied.
--
-- Additive only. NOT applied by the builder; the lead applies it.

alter table public.crm_users add column if not exists ui_prefs jsonb
  check (ui_prefs is null or jsonb_typeof(ui_prefs) = 'object');

-- The client-demo deployment keeps its own copy of the tables in the demo schema.
do $$
begin
  if to_regclass('demo.crm_users') is not null then
    execute 'alter table demo.crm_users add column if not exists ui_prefs jsonb check (ui_prefs is null or jsonb_typeof(ui_prefs) = ''object'')';
  end if;
end $$;
