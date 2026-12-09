import type { SiteContent } from "@/lib/proposals/schema";
import { navItems } from "@/lib/proposals/schema";
import { CONCEPT_COPY, fill } from "@/lib/proposals/copy";
import { Picture, Stripe, ToConfirm } from "./Chrome";

// The concept's nav, hero and footer, built the way the website builds them
// (web/src/components/nav/Nav.tsx, sections/Hero.tsx, sections/Footer.tsx), with the client's
// name, logo, photo and colours in place of ours.

const inquireHref = (path: string | null) => (path ? `#inquire-${path}` : "#inquire");

function Wordmark({ site }: { site: SiteContent }) {
  const { logo, name } = site.brand;
  return (
    <a href="#top" className="flex min-w-0 items-center gap-3 no-underline">
      {logo ? <Picture image={logo} sizes="40px" className="h-10 w-10 shrink-0 object-contain" /> : null}
      {/* A long name wraps to two short lines on a phone rather than truncating beside the button. */}
      <span className="lc-signage line-clamp-2 text-[0.62rem] leading-tight tracking-[0.06em] sm:tracking-[0.14em] text-[var(--lc-steel)] sm:line-clamp-1 sm:text-[13px]">{name}</span>
    </a>
  );
}

/** Wordmark left, up to three sections, the inquiry as the one outlined accent button. Solid surface, no blur. */
export function ConceptNav({ site }: { site: SiteContent }) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--lc-border)] bg-[var(--lc-bg)]">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-[75rem] items-center justify-between gap-6 px-6 lg:px-12">
        <Wordmark site={site} />
        <div className="flex items-center gap-8">
          <ul className="m-0 hidden list-none gap-8 whitespace-nowrap p-0 lg:flex">
            {navItems(site, CONCEPT_COPY.nav).map((item) => (
              <li key={item.id}>
                <a href={`#${item.id}`} className="lc-label text-[var(--lc-muted)] no-underline transition-colors hover:text-[var(--lc-text)]">
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          <a href="#inquire" className="lc-btn lc-btn-nav shrink-0">
            {CONCEPT_COPY.navCta}
          </a>
        </div>
      </nav>
    </header>
  );
}

/**
 * Stripe, mono eyebrow, one h1, one lead, primary + secondary button, left-aligned. Their photo takes
 * the engine's place behind the type, under the same left-to-right scrim (an even veil on a phone).
 */
export function ConceptHero({ site }: { site: SiteContent }) {
  const { hero, brand } = site;
  return (
    <section id="top" aria-labelledby="hero-title" className="relative isolate overflow-hidden">
      {hero.image ? (
        <div aria-hidden="true" className="absolute inset-0 -z-10">
          {/* Subject kept to the right of the type on desktop; the veil only covers where the type sits. */}
          <Picture image={hero.image} fill priority sizes="100vw" className="object-cover object-[70%_center]" />
          <div className="absolute inset-0 bg-[var(--lc-bg)]/65 md:bg-transparent md:bg-gradient-to-r md:from-[var(--lc-bg)] md:from-25% md:via-[var(--lc-bg)]/60 md:via-50% md:to-transparent md:to-75%" />
          <div className="absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-[var(--lc-bg)] to-transparent" />
        </div>
      ) : null}
      <div className={`mx-auto flex ${hero.image ? "min-h-[min(88svh,52rem)]" : "min-h-[min(64svh,40rem)]"} max-w-[75rem] flex-col justify-center px-6 pb-20 pt-16 lg:px-12 lg:pb-28`}>
        <Stripe className="mb-8" />
        {hero.eyebrow.length > 0 && (
          <ul className="lc-label m-0 mb-6 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-[var(--lc-accent)]">
            {hero.eyebrow.map((item, i) => (
              <li key={item} className="flex gap-x-3">
                {item}
                {i < hero.eyebrow.length - 1 && (
                  <span aria-hidden="true" className="text-[var(--lc-subtle)]">
                    ·
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        <h1 id="hero-title" className={`lc-hero max-w-[17ch]`}>
          {hero.title}
        </h1>
        <p className={`lc-lead mt-8 max-w-[52ch] text-[var(--lc-muted)]`}>{hero.body}</p>
        <div className="mt-10 flex flex-wrap gap-4">
          <a href={inquireHref(hero.primaryCta.path)} className="lc-btn lc-btn-primary">
            {hero.primaryCta.label}
          </a>
          {hero.secondaryCta ? (
            <a href={`#${hero.secondaryCta.section}`} className="lc-btn lc-btn-secondary">
              {hero.secondaryCta.label}
            </a>
          ) : null}
        </div>
        {brand.location && !hero.eyebrow.some((e) => e.toLowerCase().includes(brand.location!.toLowerCase().split(",")[0])) ? <p className="lc-label mt-12 text-[var(--lc-subtle)]">{brand.location}</p> : null}
      </div>
    </section>
  );
}

export function ConceptFooter({ site }: { site: SiteContent }) {
  const { brand, contact } = site;
  const F = CONCEPT_COPY.footer;
  // The footer always has a contact block: when no source gave an email or phone, it says so with a
  // To confirm mark instead of leaving a visitor with only the form.
  const missingDirect = !contact.email && !contact.phone;
  return (
    <footer className="border-t border-[var(--lc-border)] bg-[var(--lc-surface)]">
      <div className="mx-auto grid max-w-[75rem] grid-cols-1 gap-10 px-6 py-10 sm:grid-cols-2 lg:grid-cols-12 lg:gap-8 lg:px-12 lg:py-12">
        <div className="flex flex-col gap-4 sm:col-span-2 lg:col-span-6">
          <p className="lc-signage flex items-center gap-3 text-[var(--lc-steel)]">
            {brand.logo ? <Picture image={brand.logo} sizes="32px" className="h-8 w-8 object-contain" /> : null}
            {brand.name}
          </p>
          <p className="max-w-[44ch] text-[var(--lc-muted)]">{site.hero.body}</p>
        </div>
        <div className="flex flex-col gap-3 lg:col-span-3">
            <p className="lc-label text-[var(--lc-subtle)]">{F.contact}</p>
            {missingDirect ? (
              <p className="flex flex-wrap items-center gap-3 text-[var(--lc-text)]">
                {F.contactPending}
                <ToConfirm />
              </p>
            ) : null}
            {contact.email ? <p className="text-[var(--lc-text)]">{contact.email}</p> : null}
            {contact.phone ? <p className="text-[var(--lc-text)]">{contact.phone}</p> : null}
            {brand.location ? <p className="text-[var(--lc-muted)]">{brand.location}</p> : null}
        </div>
        {contact.links.length > 0 && (
          <div className="flex flex-col gap-3 lg:col-span-3">
            <p className="lc-label text-[var(--lc-subtle)]">{F.elsewhere}</p>
            {contact.links.map((link) => (
              <a key={link.href} href={link.href} target="_blank" rel="noopener noreferrer" className="lc-link w-fit text-[var(--lc-text)]">
                {link.label}
              </a>
            ))}
          </div>
        )}
      </div>
      <div className="border-t border-[var(--lc-border)]">
        <div className="mx-auto flex max-w-[75rem] flex-col gap-2 px-6 py-5 lg:flex-row lg:items-center lg:justify-between lg:px-12">
          <p className="lc-label text-[var(--lc-steel)]">{F.credit}</p>
          <p className="lc-caption max-w-[70ch] text-[var(--lc-subtle)]">{fill(F.note, { name: brand.name })}</p>
        </div>
      </div>
    </footer>
  );
}
