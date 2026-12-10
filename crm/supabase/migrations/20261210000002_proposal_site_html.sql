-- Build proposal, written page: the worker's page step (tools/leadgen/leadgen/proposal/page.py) has Claude
-- write the company's whole site as one HTML document under the site rules, checks it, scores it, and
-- when it passes stores it in the proposal-assets bucket.
--
-- * proposals.site_html_path  the stored page, <proposal id>/site/index-<random>.html; null means the
--                             template renders. When set, /p/<token> redirects to /p/<token>/site, which
--                             serves the page sandboxed (crm/src/app/p/[token]/site/route.ts).
-- * proposal-assets also takes the page (stored as text/plain, so the storage host never renders it;
--   only the CRM serves it as HTML) and the self-hosted woff2 fonts it names, <proposal id>/fonts/<file>.
--
-- Additive only. The demo schema gets the same column (its /p pages answer 404, as in 20261208000007).

alter table public.proposals
  add column if not exists site_html_path text
    check (site_html_path is null or (char_length(site_html_path) <= 200 and site_html_path ~ '^[0-9a-f-]{36}/site/index-[A-Za-z0-9_-]{6,40}\.html$'));

update storage.buckets
set allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'font/woff2', 'text/plain']
where id = 'proposal-assets';

-- Demo schema copy ----------------------------------------------------------------------------------

do $$
begin
  if to_regclass('demo.proposals') is null then
    return;
  end if;
  execute 'alter table demo.proposals add column if not exists site_html_path text check (site_html_path is null or (char_length(site_html_path) <= 200 and site_html_path ~ ''^[0-9a-f-]{36}/site/index-[A-Za-z0-9_-]{6,40}\.html$''))';
end $$;
