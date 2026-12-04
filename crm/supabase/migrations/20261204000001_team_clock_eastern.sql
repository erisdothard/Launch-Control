-- The team works on Eastern time. Every database function that worked out "today", a meeting's
-- day or a follow-up date did it in America/Chicago. This rewrites each of them in place,
-- changing only the time zone name, in both the live (public) and demo schemas.
do $$
declare
  f record;
begin
  for f in
    select p.oid, pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'demo') and p.prokind = 'f' and p.prosrc like '%America/Chicago%'
  loop
    execute replace(f.def, 'America/Chicago', 'America/New_York');
  end loop;
end $$;
