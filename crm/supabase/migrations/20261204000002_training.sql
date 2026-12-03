-- Training (Max's Explee list, section 7 "Making the AI better over time"): what the AI reads before it
-- writes anything. docs/plans/2026-12-max-explee-list.md, Phase 2.
--
-- * training_items: one row per piece of training, in one of Max's sections: business and product
--   information, brand voice, good and bad outreach examples, answers to common objections, pricing,
--   ideal customers, words and phrases to avoid, lead qualification criteria, and corrections to
--   remember ("rule": a standing instruction, from the Training page or the review page's
--   "Remember this for future emails").
-- * Examples carry `kind` (first_email / reply / follow_up) and an optional `industry`, so the writers
--   pick the few that fit the email and the lead (tools/leadgen/leadgen/training.py).
-- * "Previously approved emails" is not stored: the Training page lists approved and sent campaign
--   emails straight from campaign_recipients. Starring one copies it here as a good example with
--   source 'approved_email' and source_ref = the recipient id (one copy per recipient).
-- * Seeded once: the business description the Outreach Writer used to hard-code (outreach_writer.COMPANY,
--   which is now only its fallback), Max's pricing, and his three example threads (email of
--   2026-11-25: first email, the prospect's reply, our answer, the follow-up) with the two objection
--   answers in them. Sign-offs are left off the seeds: the CRM adds the signature.
--
-- Additive only: nothing reads this table until the new worker and CRM code deploy.

create table if not exists public.training_items (
  id uuid primary key default gen_random_uuid(),
  section text not null check (section in (
    'business', 'voice', 'good_example', 'bad_example', 'objection', 'pricing', 'icp', 'avoid', 'qualification', 'rule')),
  title text not null default '' check (char_length(title) <= 300),
  body text not null check (char_length(btrim(body)) between 1 and 8000),
  note text not null default '' check (char_length(note) <= 1000),
  kind text check (kind in ('first_email', 'reply', 'follow_up')),
  industry text not null default '' check (char_length(industry) <= 200),
  source text not null default 'manual' check (source in ('manual', 'seed', 'correction', 'approved_email')),
  source_ref uuid,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists training_items_source_ref on public.training_items (source_ref) where source_ref is not null;
create index if not exists training_items_section on public.training_items (section, created_at desc);

create or replace function public.training_items_touch()
 returns trigger
 language plpgsql
 set search_path to ''
as $function$
begin
  new.updated_at := now();
  return new;
end
$function$;

drop trigger if exists training_items_touch on public.training_items;
create trigger training_items_touch before update on public.training_items
  for each row execute function public.training_items_touch();

alter table public.training_items enable row level security;
drop policy if exists "crm team full access" on public.training_items;
create policy "crm team full access" on public.training_items for all to authenticated
  using ((select public.is_crm_user())) with check ((select public.is_crm_user()));

-- Demo schema copy ----------------------------------------------------------------------------------

do $$
begin
  if to_regnamespace('demo') is not null and to_regclass('demo.training_items') is null then
    execute 'create table demo.training_items (like public.training_items including all)';
    execute 'alter table demo.training_items enable row level security';
    execute 'create policy "crm team full access" on demo.training_items for all to authenticated using ((select demo.is_crm_user())) with check ((select demo.is_crm_user()))';
    execute 'create trigger training_items_touch before update on demo.training_items for each row execute function public.training_items_touch()';
    execute 'grant select, insert, update, delete on demo.training_items to authenticated';
  end if;
end $$;

-- Seeds (once per schema: skipped when any seeded row is already there) -----------------------------

create or replace function pg_temp.seed_training(target regclass)
 returns void
 language plpgsql
as $function$
declare
  n integer;
begin
  execute format('select count(*) from %s where source = ''seed''', target) into n;
  if n > 0 then return; end if;
  execute format($sql$
    insert into %s (section, title, body, note, kind, industry, source, created_by) values
    ('business', 'What Launch Control does',
     $b$Launch Control helps motorsport businesses bring in customers. It designs and builds or redesigns websites, landing pages and inquiry forms; implements and customizes a CRM made for motorsport businesses (every inquiry, driver, booking, deposit and payment in one place, with follow-ups handled by the system) and connects it to the website; and runs automated lead generation and prospect research, personalized outreach and follow-up, customer acquisition and pipeline management, partnership and dealer development, and custom integrations and automation. Max also does hands-on business development himself; he has done US market development for Hyper Racer. Teams either take the system (website, CRM, infrastructure) and sell for themselves, or combine it with Max's direct business development.$b$,
     'Max''s service list (2026-11-25). Each service is its own way in: a website client can later want the CRM, a lead gen client can later want hands-on business development.', null, '', 'seed', 'seed'),

    ('pricing', 'Hands-on business development',
     $b$Our hands-on business development engagement starts at $3,000 a month for an initial 90-day period. Website development and standalone software are separate offerings, priced on their own. Prefer understanding what they need before giving numbers.$b$,
     'Max, 2026-11-25. Only mention cost when they ask.', null, '', 'seed', 'seed'),

    ('objection', 'We already use HubSpot (or another CRM), have someone on sales and a new website',
     $b$Completely understand. I'm not necessarily suggesting you replace anything that's already working.

The main focus of what we've built is helping companies find and develop new opportunities in the first place, rather than simply managing the contacts they already have.

That could mean identifying potential dealers, researching new markets or developing a more targeted approach to finding customers.

We could also look at working alongside your existing website and sales infrastructure rather than rebuilding anything unnecessarily.$b$,
     'From Max''s example 2 (automotive manufacturer). Work alongside what they have; never knock their tools.', 'reply', '', 'seed', 'seed'),

    ('objection', 'Not sure we need another monthly expense / what does it cost?',
     $b$Absolutely. We can handle the website as a standalone project without you necessarily committing to anything else.

There are a few ways we could approach it depending on what you need. We could simply redesign the site, connect it to a CRM to better manage incoming inquiries, or build out the broader lead generation and outreach side as well.

Our hands-on business development engagement starts at $3,000 a month for an initial 90-day period, but website development and standalone software are separate offerings.

I'd rather get an understanding of what you're looking for before throwing numbers at you.$b$,
     'From Max''s example 3 (B2B service company).', 'reply', '', 'seed', 'seed'),

    ('good_example', 'Motorsports team: first email',
     $b$Subject: Business development for your racing programs

Hey Ryan,

I came across your arrive-and-drive program and wanted to reach out.

I've been working in motorsports business development, most recently with Hyper Racer, and have been building Launch Control, where we develop websites, CRM systems and lead generation infrastructure for businesses looking to bring in and manage more customers.

For a team like yours, I think there could be some interesting applications around generating driver inquiries, improving how those inquiries come through the website and developing a pipeline of prospective drivers for upcoming events.

I can also get involved directly on the business development side, particularly when it comes to finding drivers and filling seats.

Would you be open to a quick conversation sometime next week?$b$,
     'Max''s example 1, 2026-11-25.', 'first_email', 'motorsports team, arrive and drive, endurance, racing', 'seed', 'seed'),

    ('good_example', 'Motorsports team: our answer to an interested reply',
     $b$Their reply: "Interesting timing. We're actually looking to fill a couple of seats next season. Our website is also something we've been meaning to update. Most of our customers come through word of mouth, so I'd be interested in hearing what you have in mind."

Our answer:

Hey Ryan,

Glad to hear it. That sounds like something we could potentially help with on both fronts.

I'd be interested in understanding what seats you're looking to fill and what you'd like to do differently with the website. We could look at making the programs easier to explore online while also developing a more proactive approach to finding drivers.

The nice thing about having the website and CRM connected is that we'd be able to keep track of those inquiries and conversations in one place.

How's your availability looking next week?$b$,
     'Max''s example 1. Answers what they raised (seats, website) and nothing else.', 'reply', 'motorsports team, arrive and drive, endurance, racing', 'seed', 'seed'),

    ('good_example', 'Motorsports team: follow-up with no reply',
     $b$Hey Ryan,

One thing I thought might be particularly relevant to your program is having individual pages for upcoming race opportunities, where prospective drivers can inquire directly and those conversations are automatically organized in the CRM.

Combined with some targeted outreach, it could be a useful way of developing interest in seats further in advance.

Happy to show you a bit of what we've built.$b$,
     'Max''s example 1. A new, specific reason to reply; never "just checking in".', 'follow_up', 'motorsports team, arrive and drive, endurance, racing', 'seed', 'seed'),

    ('good_example', 'Automotive manufacturer: first email',
     $b$Subject: Customer and dealer development

Hey Alex,

I came across your company while looking at independent automotive manufacturers and thought it was worth getting in touch.

Through Launch Control, we develop websites and systems that help businesses identify prospective customers and commercial partners, conduct personalized outreach and manage those relationships from the initial conversation onward.

Given the nature of your product, I think there could be some interesting opportunities on both the customer acquisition and dealer development sides, as well as how those opportunities are captured and managed through your website.

That's also an area I've been working in personally through the US market development of Hyper Racer.

Would be good to connect and hear a little more about what you're working toward.$b$,
     'Max''s example 2, 2026-11-25.', 'first_email', 'automotive manufacturer, race car manufacturer, dealers', 'seed', 'seed'),

    ('good_example', 'Automotive manufacturer: our answer to "we already use HubSpot"',
     $b$Their reply: "Thanks for reaching out. We're already using HubSpot and have someone handling sales internally. We also recently had our website redesigned. How is what you're offering different?"

Our answer:

Hey Alex,

Completely understand. I'm not necessarily suggesting you replace anything that's already working.

The main focus of what we've built is helping companies find and develop new opportunities in the first place, rather than simply managing the contacts they already have.

That could mean identifying potential dealers, researching new markets or developing a more targeted approach to finding customers.

We could also look at working alongside your existing website and sales infrastructure rather than rebuilding anything unnecessarily.

Happy to show you what we've built if you're curious.$b$,
     'Max''s example 2.', 'reply', 'automotive manufacturer, race car manufacturer, dealers', 'seed', 'seed'),

    ('good_example', 'Automotive manufacturer: follow-up with no reply',
     $b$Hey Alex,

I wanted to touch base again, particularly regarding the dealer development side of things.

I've been doing similar work with Hyper Racer, identifying potential regional partners, qualifying them and managing those conversations as part of the broader sales pipeline.

Depending on your plans for expansion, there may be some overlap with what we're doing.

Would be good to connect.$b$,
     'Max''s example 2. Expands one idea from the first email (dealers).', 'follow_up', 'automotive manufacturer, race car manufacturer, dealers', 'seed', 'seed'),

    ('good_example', 'B2B service company: first email',
     $b$Subject: Website and new client acquisition

Hey Chris,

I came across your company while looking at businesses working with specialty manufacturers and wanted to introduce myself.

We've been building Launch Control, where we help businesses with everything from website design and CRM implementation to finding prospective clients, conducting personalized outreach and managing the resulting conversations.

The idea is to have the website, lead generation and sales process working together rather than operating as completely separate things.

I also work directly with businesses on developing new commercial opportunities, so there's flexibility in terms of how involved we get.

I'd be curious to hear how you're currently approaching new client acquisition and whether there might be some overlap with what we're doing.$b$,
     'Max''s example 3, 2026-11-25.', 'first_email', 'b2b services, service company, suppliers, specialty manufacturers', 'seed', 'seed'),

    ('good_example', 'B2B service company: our answer to "what does it cost?"',
     $b$Their reply: "Sounds interesting. We've actually been discussing rebuilding our website, but we're not sure we need another monthly software expense right now. Do you offer website development separately, and what does something like this cost?"

Our answer:

Hey Chris,

Absolutely. We can handle the website as a standalone project without you necessarily committing to anything else.

There are a few ways we could approach it depending on what you need. We could simply redesign the site, connect it to a CRM to better manage incoming inquiries, or build out the broader lead generation and outreach side as well.

Our hands-on business development engagement starts at $3,000 a month for an initial 90-day period, but website development and standalone software are separate offerings.

I'd rather get an understanding of what you're looking for before throwing numbers at you.

Happy to jump on a quick call and go through it.$b$,
     'Max''s example 3. They asked about the website, so the answer stays on the website.', 'reply', 'b2b services, service company, suppliers, specialty manufacturers', 'seed', 'seed'),

    ('good_example', 'B2B service company: follow-up with no reply',
     $b$Hey Chris,

I wanted to mention that we also take on standalone website development projects, so there doesn't necessarily need to be a commitment to the broader lead generation or business development side of things.

Depending on what you're looking to accomplish, there may be a few different ways we could help.

Happy to have a conversation whenever convenient.$b$,
     'Max''s example 3. Introduces a different way in (a standalone website).', 'follow_up', 'b2b services, service company, suppliers, specialty manufacturers', 'seed', 'seed'),

    ('avoid', '', 'just checking in', 'Max: move away from the typical automated follow-up.', null, '', 'seed', 'seed'),
    ('avoid', '', 'did you see my last email', 'Max: each follow-up gives a new reason to reply instead.', null, '', 'seed', 'seed'),
    ('avoid', '', 'received my previous email', 'Max: each follow-up gives a new reason to reply instead.', null, '', 'seed', 'seed'),

    ('icp', 'Businesses that sell bookings to drivers',
     $b$Best fit: arrive-and-drive programs, endurance teams, racing schools, driver development, HPDE and track day organizers, driving experiences and rental fleets. Also good: motorsport clubs, karting, sim racing and race car manufacturers. Beyond motorsport, independent automotive manufacturers (customer and dealer development) and B2B service companies that sell to specialty manufacturers.$b$,
     'From the Outreach Writer''s segment order and Max''s three examples.', null, '', 'seed', 'seed'),

    ('qualification', 'Not a fit',
     $b$Parts sellers and street tuning shops are not a fit: Max marked all 13 of them "not a fit" on the October and November runs. Race prep shops are a weaker fit than businesses that sell seats, track days or experiences.$b$,
     '', null, '', 'seed', 'seed')
  $sql$, target);
end
$function$;

select pg_temp.seed_training('public.training_items');
do $$
begin
  if to_regclass('demo.training_items') is not null then
    perform pg_temp.seed_training('demo.training_items');
  end if;
end $$;
