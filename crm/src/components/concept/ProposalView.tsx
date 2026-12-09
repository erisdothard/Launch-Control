import type { CapturedView, ProposalContent, ProposalImage, SiteContent } from "@/lib/proposals/schema";
import { PROPOSAL_COPY, fill } from "@/lib/proposals/copy";
import { BrandMark } from "@/components/brand/BrandMark";
import { BrowserFrame, PhoneFrame, Section, SectionHead, Stripe } from "./Chrome";

// The one-page proposal (/p/<token>/proposal). It comes from Launch Control, so it wears our own
// colours (yellow leads); the client's brand lives on the concept it links to. Order: what's weak
// today, the new site, the CRM set up their way, the next step on the yellow panel.

const P = PROPOSAL_COPY;

interface ProposalViewProps {
  site: SiteContent;
  proposal: ProposalContent;
  view: CapturedView;
  conceptHref: string;
  /** The team member who built it; the next-steps panel gets a reply button when there is one. */
  replyTo?: string | null;
}

/** Columns that come out even: pairs in two, threes in three, anything else in one. */
function spread(count: number): string {
  if (count % 2 === 0) return "lg:grid lg:grid-cols-2 lg:gap-x-12";
  if (count % 3 === 0) return "lg:grid lg:grid-cols-3 lg:gap-x-10";
  return "";
}

function Points({ points, twoUp = false }: { points: string[]; twoUp?: boolean }) {
  if (points.length === 0) return null;
  return (
    <ul className={`m-0 list-none border-t border-[var(--lc-border)] p-0 ${twoUp ? spread(points.length) : ""}`}>
      {points.map((point, i) => (
        <li key={point} className="grid grid-cols-[2.5rem_1fr] items-baseline gap-3 border-b border-[var(--lc-border)] py-4">
          <span className="lc-label tabular-nums text-[var(--lc-accent)]">
            {String(i + 1).padStart(2, "0")}
          </span>
          <span className="text-[var(--lc-text)]">{point}</span>
        </li>
      ))}
    </ul>
  );
}

/** Desktop capture in a browser frame, the phone capture overlapping its bottom-left corner (DESIGN.md "Work"). */
function Collage({ desktop, mobile, label }: { desktop: ProposalImage | null; mobile: ProposalImage | null; label: string }) {
  if (!desktop && !mobile) return null;
  return (
    <div className="relative pb-10 sm:pb-16">
      {desktop ? (
        <div className="hidden sm:ml-[24%] sm:block">
          <BrowserFrame image={desktop} sizes="(min-width: 1024px) 560px, 80vw" label={label} />
        </div>
      ) : null}
      {mobile ? (
        <PhoneFrame
          image={mobile}
          sizes="(min-width: 640px) 200px, 260px"
          className={`mx-auto w-[260px] ${desktop ? "sm:absolute sm:bottom-0 sm:left-0 sm:mx-0 sm:w-[22%] sm:max-w-[170px]" : ""}`}
        />
      ) : null}
    </div>
  );
}

export default function ProposalView({ site, proposal, view, conceptHref, replyTo = null }: ProposalViewProps) {
  const [today, newSite, crm, next] = proposal.sections;
  const name = site.brand.name;
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[var(--lc-border)] bg-[var(--lc-bg)]">
        <div className="mx-auto flex h-16 max-w-[75rem] items-center justify-between gap-6 px-6 lg:px-12">
          <span className="lc-signage flex items-center gap-2.5 whitespace-nowrap text-[12px] text-[var(--lc-steel)]">
            <BrandMark className="h-6 w-auto shrink-0" />
            <span className="hidden sm:inline">{P.brand}</span>
          </span>
          <a href={conceptHref} className="lc-btn lc-btn-nav whitespace-nowrap">
            <span className="sm:hidden">{P.conceptShort}</span>
            <span className="hidden sm:inline">{P.openConcept}</span>
          </a>
        </div>
      </header>

      <main>
        <section aria-labelledby="proposal-title" className="mx-auto grid max-w-[75rem] grid-cols-1 gap-12 px-6 pb-16 pt-16 lg:grid-cols-12 lg:px-12 lg:pb-24 lg:pt-24">
          <div className="lg:col-span-8">
            <Stripe className="mb-8" />
            <p className="lc-label mb-6 text-[var(--lc-accent)]">{fill(P.preparedFor, { name })}</p>
            <h1 id="proposal-title" className="lc-hero max-w-[20ch]">
              {proposal.headline}
            </h1>
            <p className="lc-lead mt-8 max-w-[60ch] text-[var(--lc-muted)]">{proposal.intro}</p>
            <p className="lc-label mt-10 text-[var(--lc-subtle)]">{P.preparedBy}</p>
          </div>
          {/* The page's four parts as a contents list: the reader sees the whole proposal at a glance. */}
          <nav aria-label={P.contents} className="hidden lg:col-span-4 lg:block lg:self-center">
            <p className="lc-label mb-4 text-[var(--lc-subtle)]">{P.contents}</p>
            <ol className="m-0 list-none border-t border-[var(--lc-border)] p-0">
              {proposal.sections.map((s, i) => (
                <li key={s.id} className="border-b border-[var(--lc-border)]">
                  <a href={`#${s.id}`} className="grid grid-cols-[2.5rem_1fr] items-baseline gap-3 py-4 text-[var(--lc-text)] no-underline transition-colors hover:text-[var(--lc-accent)]">
                    <span className="lc-label tabular-nums text-[var(--lc-accent)]">{String(i + 1).padStart(2, "0")}</span>
                    <span>{s.title}</span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>
        </section>

        <Section id="today" tone="surface">
          <SectionHead id="today" title={today.title} intro={today.body} index={0} />
          {view.current?.desktop || view.current?.mobile ? (
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
              <div className="lg:col-span-5">
                <Points points={today.points} />
              </div>
              <div className="lg:col-span-7">
                <p className="lc-label mb-4 text-[var(--lc-subtle)]">{P.currentLabel}</p>
                <Collage desktop={view.current.desktop} mobile={view.current.mobile} label={view.current.url} />
              </div>
            </div>
          ) : (
            // No site of their own: nothing to picture, so the points run across the section in two columns.
            <Points points={today.points} twoUp />
          )}
        </Section>

        <Section id="site">
          <SectionHead id="site" title={newSite.title} intro={newSite.body} index={1} />
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
            <div className="flex flex-col gap-8 lg:col-span-5">
              <Points points={newSite.points} />
              <a href={conceptHref} className="lc-btn lc-btn-primary w-full sm:w-fit">
                {P.openConcept}
              </a>
            </div>
            <div className="lg:col-span-7 lg:self-center">
              <Collage desktop={view.concept?.desktop ?? null} mobile={view.concept?.mobile ?? null} label={P.conceptLabel} />
            </div>
          </div>
        </Section>

        <Section id="crm" tone="surface">
          <SectionHead id="crm" title={crm.title} intro={crm.body} index={2} />
          <ul className="m-0 grid list-none grid-cols-1 border-t border-[var(--lc-border)] p-0 sm:grid-cols-2">
            {P.crmFeatures.map((f, i) => (
              <li key={f.id} className="border-b border-[var(--lc-border)] py-6 sm:px-5 sm:[&:nth-child(odd)]:border-r sm:[&:nth-child(odd)]:pl-0">
                <p className="lc-label mb-3 tabular-nums text-[var(--lc-accent)]">
                  {String(i + 1).padStart(2, "0")}
                </p>
                <h3 className="lc-title">{f.title}</h3>
                <p className="mt-3 max-w-[40ch] text-[var(--lc-muted)]">{f.body}</p>
              </li>
            ))}
          </ul>
          {crm.points.length > 0 && (
            <div className="mt-12">
              <p className="lc-label mb-4 text-[var(--lc-subtle)]">{fill(P.setUpFor, { name })}</p>
              <Points points={crm.points} twoUp />
            </div>
          )}
        </Section>

        <section id="next" aria-labelledby="next-title" className="bg-[var(--lc-panel)] text-[var(--lc-on-panel)]">
          <div className="mx-auto grid max-w-[75rem] grid-cols-1 gap-10 px-6 py-16 lg:grid-cols-12 lg:gap-12 lg:px-12 lg:py-20">
            <div className="flex flex-col gap-8 lg:col-span-5">
              <div>
                <p className="lc-label mb-4 opacity-80">04</p>
                <h2 id="next-title" className="lc-display !text-[var(--lc-on-panel)]">
                  {next.title}
                </h2>
              </div>
              {/* The ways forward sit under the title: open the concept, or write back to whoever built it. */}
              <div className="flex flex-col gap-3 sm:flex-row lg:flex-col lg:items-start">
                <a href={conceptHref} className="lc-btn lc-btn-inverse w-full whitespace-nowrap sm:w-auto">
                  {P.openConcept}
                </a>
                {replyTo ? (
                  <a href={`mailto:${replyTo}?subject=${encodeURIComponent(fill(P.replySubject, { name }))}`} className="lc-btn lc-btn-outline-dark w-full whitespace-nowrap sm:w-auto">
                    {P.reply}
                  </a>
                ) : null}
              </div>
            </div>
            <div className="flex flex-col gap-6 lg:col-span-7 lg:self-end">
              <p className="lc-lead max-w-[56ch]">{next.body}</p>
            </div>
            {/* The items to confirm run across the panel under both columns, so a long list never leaves
                the title side standing empty. */}
            {next.points.length > 0 && (
              <ul className={`m-0 list-none border-t border-current p-0 lg:col-span-12 ${next.points.length > 3 ? "lg:grid lg:grid-cols-2 lg:gap-x-12" : ""}`}>
                {next.points.map((point) => (
                  <li key={point} className="border-b border-current py-3 opacity-90">
                    {point}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--lc-border)] bg-[var(--lc-surface)]">
        <div className="mx-auto flex max-w-[75rem] flex-col gap-2 px-6 py-6 lg:flex-row lg:items-center lg:justify-between lg:px-12">
          <p className="lc-label text-[var(--lc-steel)]">{P.preparedBy}</p>
          <p className="lc-caption text-[var(--lc-subtle)]">{fill(P.footerNote, { name })}</p>
        </div>
      </footer>
    </>
  );
}
