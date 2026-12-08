-- The seeded "What Launch Control does" note told the email writer the CRM puts "every inquiry,
-- driver, booking, deposit and payment in one place, with follow-ups handled by the system". The CRM
-- takes no payments or deposits and sends nothing by itself (harness run 2026-12-08b). Replace that
-- sentence wherever it is; the rest of the note stays as the team wrote it.
do $$
declare t text;
begin
  foreach t in array array['public.training_items', 'demo.training_items'] loop
    if to_regclass(t) is not null then
      execute format($q$update %s set body = replace(body,
        'every inquiry, driver, booking, deposit and payment in one place, with follow-ups handled by the system',
        'every inquiry and conversation in one place, with follow-up emails drafted for the team')
        where body like '%%deposit and payment in one place%%'$q$, t);
    end if;
  end loop;
end $$;
