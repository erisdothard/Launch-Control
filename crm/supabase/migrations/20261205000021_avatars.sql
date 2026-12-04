-- Profile pictures (Max's Nov 25 list, section 11).
--
-- * crm_users.avatar_path: where this person's picture sits in the `avatars` bucket, as
--   "<auth user id>/avatar-v<number>.<webp|jpg|png>". Null means no picture (the sidebar shows their
--   initial). Every upload gets a new file name, so a browser never shows an old picture from cache.
-- * Bucket `avatars`: private, 2 MB per file, photo formats only. SVG is left out on purpose: it is
--   a document that can carry scripts. Storage enforces the size and type itself, on top of the
--   CRM's own check (crm/src/lib/profile/avatar.ts).
-- * Policies, modelled on the `email-attachments` bucket (20261021000001_full_inbox_campaigns.sql):
--   the team can see each other's pictures; a person can add, replace and remove files only in the
--   folder named after their own user id.
--
-- The CRM serves pictures through /api/avatar/<path> as the signed-in person, so nothing here is
-- public. The demo deployment's visitor is not on public.crm_users and so cannot upload; the
-- Profile page says so instead of offering it.
--
-- Additive only. NOT applied by the builder; the lead applies it.

alter table public.crm_users add column if not exists avatar_path text
  check (avatar_path is null or avatar_path ~ '^[0-9a-f-]{36}/avatar-v[0-9]{10,16}\.(webp|jpg|png)$');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', false, 2097152, array['image/webp', 'image/jpeg', 'image/png'])
  on conflict (id) do update
    set public = false,
        file_size_limit = excluded.file_size_limit,
        allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "crm team reads avatars" on storage.objects;
create policy "crm team reads avatars" on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and (select public.is_crm_user()));

drop policy if exists "crm user adds own avatar" on storage.objects;
create policy "crm user adds own avatar" on storage.objects for insert to authenticated
  with check (
    bucket_id = 'avatars'
    and (select public.is_crm_user())
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/avatar-v[0-9]{10,16}\.(webp|jpg|png)$'
  );

drop policy if exists "crm user replaces own avatar" on storage.objects;
create policy "crm user replaces own avatar" on storage.objects for update to authenticated
  using (
    bucket_id = 'avatars'
    and (select public.is_crm_user())
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'avatars'
    and (select public.is_crm_user())
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/avatar-v[0-9]{10,16}\.(webp|jpg|png)$'
  );

drop policy if exists "crm user removes own avatar" on storage.objects;
create policy "crm user removes own avatar" on storage.objects for delete to authenticated
  using (
    bucket_id = 'avatars'
    and (select public.is_crm_user())
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- The client-demo deployment keeps its own copy of the tables in the demo schema.
do $$
begin
  if to_regclass('demo.crm_users') is not null then
    execute 'alter table demo.crm_users add column if not exists avatar_path text check (avatar_path is null or avatar_path ~ ''^[0-9a-f-]{36}/avatar-v[0-9]{10,16}\.(webp|jpg|png)$'')';
  end if;
end $$;
