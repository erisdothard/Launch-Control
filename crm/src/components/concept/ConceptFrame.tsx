import type { SiteContent } from "@/lib/proposals/schema";
import { navItems } from "@/lib/proposals/schema";
import { CONCEPT_COPY, fill } from "@/lib/proposals/copy";
import { Picture, ToConfirm, DraftTag } from "./Chrome";

// The concept's nav, hero and footer. The site is the company's own: its name, logo, photos,
// colours, ground, type and corner shape (conceptTheme.ts). Nothing of Launch Control's shows.

const inquireHref = (path: string | null) => (path ? `#inquire-${path}` : "#inquire");
/**
 * A tel: link from a printed phone number, or null when it is not one number we can dial. Only the
 * first number is used ("555-1212 / 555-3434", "555-1212 ext 12"): digits, with a leading + kept.
 */
export function telHref(phone: string): string | null {
  const first = phone.split(/\s*(?:\/|,|;|\bor\b|\bext\.?|\bx\b)\s*/i)[0] ?? "";
  const digits = first.trim().replace(/(?!^\+)[^\d]/g, "");
  return digits.replace("+", "").length >= 7 ? `tel:${digits}` : null;
}

/** The call bar across the bottom of a phone screen, when the company's number is known. */
export function CallBar({ phone }: { phone: string }) {
  const href = telHref(phone);
  if (!href) return null;
  return (
    <a href={href} className="lc-callbar">
      {fill(CONCEPT_COPY.call, { phone })}
    </a>
  );
}

function Wordmark({ site }: { site: SiteContent }) {
  const { logo, name } = site.brand;
  return (
    <a href="#top" className="flex min-w-0 items-center gap-3 no-underline">
      {logo ? <Picture image={logo} sizes="112px" className="h-11 w-auto max-w-[7rem] shrink-0 object-contain" /> : null}
      {/* On a phone their logo carries the name; with no logo the name wraps to two short lines. */}
      <span className={`lc-signage line-clamp-2 leading-tight text-[var(--lc-steel)] sm:line-clamp-1 ${logo ? "max-sm:sr-only" : ""}`}>{name}</span>
    </a>
  );
}

/** Wordmark left, up to three sections, the inquiry as the one filled button. Solid surface, no blur. */
export function ConceptNav({ site }: { site: SiteContent }) {
  return (
    <header className="sticky top-0 z-30 border-b border-[var(--lc-border)] bg-[var(--lc-bg)]">
      <nav aria-label="Main" className="mx-auto flex h-[4.5rem] max-w-[75rem] items-center justify-between gap-6 px-6 lg:px-12">
        <div className="flex min-w-0 items-center gap-3">
          <Wordmark site={site} />
          <DraftTag />
        </div>
        <div className="flex items-center gap-8">
          <ul className="m-0 hidden list-none gap-8 whitespace-nowrap p-0 lg:flex">
            {navItems(site, CONCEPT_COPY.nav).map((item) => (
              <li key={item.id}>
                <a href={`#${item.id}`} className="text-[0.975rem] font-medium text-[var(--lc-muted)] no-underline transition-colors hover:text-[var(--lc-text)]">
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
          {telHref(site.contact.phone) ? (
            <a href={telHref(site.contact.phone) ?? undefined} className="hidden whitespace-nowrap font-semibold text-[var(--lc-text)] no-underline md:inline">
              {site.contact.phone}
            </a>
          ) : null}
          <a href="#inquire" className="lc-btn lc-btn-primary !min-h-[2.75rem] shrink-0 !px-5">
            {CONCEPT_COPY.navCta}
          </a>
        </div>
      </nav>
    </header>
  );
}

function Eyebrow({ items, className }: { items: readonly string[]; className: string }) {
  if (items.length === 0) return null;
  return (
    // Stacked on a phone; in a row from sm, with a slash so two labels never read as one phrase.
    <ul className={`lc-label m-0 mb-5 flex list-none flex-col gap-y-1 p-0 sm:flex-row sm:flex-wrap ${className}`}>
      {items.map((item, i) => (
        <li key={item}>
          {i > 0 ? (
            <span aria-hidden="true" className="mx-3 hidden opacity-50 sm:inline">
              {CONCEPT_COPY.eyebrowSeparator}
            </span>
          ) : null}
          {item}
        </li>
      ))}
    </ul>
  );
}

function HeroActions({ site, onPanel = false }: { site: SiteContent; onPanel?: boolean }) {
  const { hero } = site;
  return (
    <div className="mt-9 flex flex-wrap gap-4">
      <a href={inquireHref(hero.primaryCta.path)} className={`lc-btn ${onPanel ? "lc-btn-inverse" : "lc-btn-primary"} w-full sm:w-auto`}>
        {hero.primaryCta.label}
      </a>
      {hero.secondaryCta ? (
        <a href={`#${hero.secondaryCta.section}`} className={`lc-btn ${onPanel ? "lc-btn-outline-dark" : "lc-btn-secondary"} w-full sm:w-auto`}>
          {hero.secondaryCta.label}
        </a>
      ) : null}
    </div>
  );
}

/**
 * One h1, one lead, a primary and a secondary button, in the layout the direction chose for this
 * company: their photo behind the type, their photo framed beside the type, or (with no photo that
 * qualifies) type on their own colour.
 */
export function ConceptHero({ site, layout }: { site: SiteContent; layout: "photo" | "split" | "type" }) {
  const { hero, brand } = site;
  if (layout === "type" || !hero.image) {
    // No photo that can carry the screen: their own mark does, at sign size, beside the headline.
    const mark = brand.logo && brand.logo.width >= 400 ? brand.logo : null;
    return (
      <section id="top" aria-labelledby="hero-title">
        <div className="mx-auto grid max-w-[75rem] grid-cols-1 items-center gap-10 px-6 py-12 lg:grid-cols-12 lg:gap-12 lg:px-12 lg:py-16">
          <div className={mark ? "lg:col-span-7" : "lg:col-span-12"}>
            <Eyebrow items={hero.eyebrow} className="text-[var(--lc-accent)]" />
            <h1 id="hero-title" className="lc-hero max-w-[16ch]">
              {hero.title}
            </h1>
            <p className="lc-lead mt-7 max-w-[50ch] text-[var(--lc-muted)]">{hero.body}</p>
            <HeroActions site={site} />
          </div>
          {mark ? (
            <div className="order-first flex justify-center lg:order-none lg:col-span-5">
              <Picture image={mark} priority sizes="(min-width: 1024px) 416px, 176px" className="h-auto w-[min(44vw,11rem)] object-contain lg:w-[26rem]" />
            </div>
          ) : null}
        </div>
      </section>
    );
  }
  if (layout === "split") {
    return (
      <section id="top" aria-labelledby="hero-title">
        <div className="mx-auto grid max-w-[75rem] grid-cols-1 items-center gap-10 px-6 py-12 lg:grid-cols-12 lg:gap-12 lg:px-12 lg:py-20">
          <div className="lg:col-span-6">
            <Eyebrow items={hero.eyebrow} className="text-[var(--lc-accent)]" />
            <h1 id="hero-title" className="lc-hero max-w-[16ch]">
              {hero.title}
            </h1>
            <p className="lc-lead mt-7 max-w-[48ch] text-[var(--lc-muted)]">{hero.body}</p>
            <HeroActions site={site} />
          </div>
          <div className="lc-frame relative aspect-[4/3] overflow-hidden lg:col-span-6">
            <Picture image={hero.image} fill priority sizes="(min-width: 1024px) 560px, 100vw" className="object-cover" />
          </div>
        </div>
      </section>
    );
  }
  return (
    <section id="top" aria-labelledby="hero-title" className="relative isolate overflow-hidden">
      {/* On a phone the photo stands above the type, uncovered; from md up it fills the hero behind the
          type, the subject kept to the right and the veil only where the type sits. */}
      <div aria-hidden="true" className="relative aspect-[4/3] md:absolute md:inset-0 md:-z-10 md:aspect-auto">
        <Picture image={hero.image} fill priority sizes="100vw" className="object-cover object-[70%_center]" />
        <div className="absolute inset-0 hidden bg-gradient-to-r from-[var(--lc-bg)] from-35% via-[var(--lc-bg)]/80 via-55% to-transparent to-85% md:block" />
      </div>
      <div className="mx-auto flex max-w-[75rem] flex-col justify-center px-6 pb-16 pt-8 md:min-h-[min(84svh,48rem)] md:pt-16 lg:px-12 lg:pb-24">
        <Eyebrow items={hero.eyebrow} className="text-[var(--lc-accent)]" />
        <h1 id="hero-title" className="lc-hero max-w-[17ch] md:max-w-[48%]">
          {hero.title}
        </h1>
        <p className="lc-lead mt-7 max-w-[52ch] text-[var(--lc-muted)] md:max-w-[42%]">{hero.body}</p>
        <HeroActions site={site} />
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
              <>
                <a href="#inquire" className="lc-link w-fit text-[var(--lc-text)]">
                  {F.contactForm}
                </a>
                <p className="flex flex-wrap items-center gap-3 text-[var(--lc-muted)]">
                  {F.contactPending}
                  <ToConfirm />
                </p>
              </>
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
          <p className="lc-caption max-w-[70ch] text-[var(--lc-subtle)]">{F.note}</p>
        </div>
      </div>
    </footer>
  );
}
