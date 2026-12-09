import type { ProposalSection } from "@/lib/proposals/schema";
import { Picture, Section, SectionHead, ToConfirm } from "./Chrome";
import ScheduleTabs from "./ScheduleTabs";

// The concept's content sections, in the website's layout vocabulary (DESIGN.md "Layout vocabulary"):
// ruled editorial panels, a 5/7 title + lede split, numbered cells, hairline dividers, no cards.

type Of<K extends ProposalSection["kind"]> = Extract<ProposalSection, { kind: K }>;

const CELL_BORDERS =
  "border-b border-[var(--lc-border)] sm:border-r sm:[&:nth-child(2n)]:border-r-0 lg:[&:nth-child(2n)]:border-r lg:[&:nth-child(3n)]:border-r-0";

/** What they offer: numbered ruled cells (web sections/Build.tsx), each with its own inquiry button. */
function Offers({ section }: { section: Of<"offers"> }) {
  const cols = section.items.length === 2 || section.items.length === 4 ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3";
  const borders = section.items.length === 2 || section.items.length === 4 ? "border-b border-[var(--lc-border)] sm:border-r sm:[&:nth-child(2n)]:border-r-0" : CELL_BORDERS;
  // Images on every card or on none, so numbers, titles and buttons stay in line across the row.
  const pictured = section.items.every((i) => i.image);
  return (
    <Section id={section.id}>
      <SectionHead id={section.id} title={section.title} intro={section.intro} />
      <ul className={`m-0 grid list-none grid-cols-1 border-t border-[var(--lc-border)] p-0 ${cols}`}>
        {section.items.map((item, index) => (
          <li key={item.title} className={`${borders} transition-colors duration-150 hover:bg-[var(--lc-elevated)]/60`}>
            <div className="flex h-full flex-col gap-4 py-8 sm:px-6">
              {pictured && item.image ? (
                // A drawing on white or a photo, both framed the same: one ratio across the row.
                <div className="relative mb-2 aspect-[16/9] overflow-hidden border border-[var(--lc-border)] bg-[var(--lc-surface)]">
                  <Picture
                    image={item.image}
                    fill
                    sizes="(min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw"
                    className={item.image.width >= 2.4 * item.image.height ? "object-contain" : "object-cover"}
                  />
                </div>
              ) : null}
              {/* Same height with or without the To confirm chip, so titles line up across the row. */}
              <div className="flex min-h-7 flex-wrap items-center gap-3">
                <p className="lc-label tabular-nums text-[var(--lc-accent)]">
                  {String(index + 1).padStart(2, "0")}
                </p>
                {item.confirm ? <ToConfirm /> : null}
              </div>
              <h3 className="lc-title">{item.title}</h3>
              {item.body ? <p className="max-w-[40ch] text-[var(--lc-muted)]">{item.body}</p> : null}
              {item.points.length > 0 && (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {item.points.map((point) => (
                    <li key={point} className="grid grid-cols-[0.75rem_1fr] items-baseline gap-3 text-[var(--lc-text)]">
                      <span aria-hidden="true" className="h-[2px] w-3 translate-y-[-0.3em] bg-[var(--lc-accent)]" />
                      <span className="text-[1rem] leading-snug">{point}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-auto flex flex-col gap-4 pt-2">
                {item.meta ? <p className="border-t border-[var(--lc-border)] pt-4 font-semibold leading-snug text-[var(--lc-text)]">{item.meta}</p> : null}
                {item.cta ? (
                  <a href={item.cta.path ? `#inquire-${item.cta.path}` : "#inquire"} className="lc-btn lc-btn-secondary w-full sm:w-fit">
                    {item.cta.label}
                  </a>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Who they are: title across, story and highlights below; their photo beside the story when there is one. */
function StoryBody({ section }: { section: Of<"story"> }) {
  return (
    <>
      {section.body.split(/\n{2,}/).map((para) => (
        <p key={para.slice(0, 40)} className="lc-lead max-w-[60ch] text-[var(--lc-muted)]">
          {para}
        </p>
      ))}
    </>
  );
}

function Story({ section }: { section: Of<"story"> }) {
  // The head always runs full width, so a long title never stacks into a narrow column. With a photo,
  // the photo holds the left column and stays in view beside the story; without one, story and
  // highlights sit side by side.
  return (
    <Section id={section.id} tone="surface">
      <SectionHead id={section.id} title={section.title} />
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
        {section.image ? (
          <div className="lg:col-span-5">
            {/* A tight 4:5 crop on the subject: a wide frame brings in other people and sponsor walls. */}
            <div className={`relative ${section.image.height > section.image.width ? "aspect-[4/5]" : "aspect-[4/3]"} overflow-hidden border border-[var(--lc-border)] lg:sticky lg:top-24`}>
              <Picture image={section.image} fill sizes="(min-width: 1024px) 440px, 100vw" className="object-cover object-[50%_30%]" />
            </div>
          </div>
        ) : null}
        <div className={`flex flex-col gap-8 ${section.image ? "lg:col-span-7" : section.highlights.length > 0 ? "lg:col-span-6" : "lg:col-span-12"}`}>
          <StoryBody section={section} />
          {section.image ? <Highlights section={section} /> : null}
        </div>
        {section.image || section.highlights.length === 0 ? null : (
          <div className="lg:col-span-6">
            <Highlights section={section} />
          </div>
        )}
      </div>
    </Section>
  );
}

/** A ruled, numbered list. When every item waits on sign-off, one mark covers the list instead of a chip per row. */
function Highlights({ section }: { section: Of<"story"> }) {
  if (section.highlights.length === 0) return null;
  const allConfirm = section.highlights.every((h) => h.confirm);
  return (
    <div>
      {allConfirm ? (
        <div className="mb-3">
          <ToConfirm />
        </div>
      ) : null}
      <ul className="m-0 list-none border-t border-[var(--lc-border)] p-0">
        {section.highlights.map((h, i) => (
          <li key={h.text} className="grid grid-cols-[2.5rem_1fr] items-baseline gap-3 border-b border-[var(--lc-border)] py-4">
            <span className="lc-label tabular-nums text-[var(--lc-accent)]">{String(i + 1).padStart(2, "0")}</span>
            <span className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[var(--lc-text)]">
              {h.text}
              {h.confirm && !allConfirm ? <ToConfirm /> : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Schedule({ section }: { section: Of<"schedule"> }) {
  return (
    <Section id={section.id}>
      <SectionHead id={section.id} title={section.title} intro={section.intro} />
      <ScheduleTabs groups={section.groups} />
      {section.footnote ? <p className="lc-caption mt-8 max-w-[70ch] text-[var(--lc-subtle)]">{section.footnote}</p> : null}
    </Section>
  );
}

/** Photos and links out: their films, clips and profiles. */
const isBanner = (i: { width: number; height: number }) => i.width >= 2.2 * i.height;

function Media({ section }: { section: Of<"media"> }) {
  const photos = section.images.filter((i) => !isBanner(i));
  const banners = section.images.filter(isBanner);
  return (
    <Section id={section.id} tone="surface">
      <SectionHead id={section.id} title={section.title} intro={section.intro} />
      {photos.length > 0 && (
        <div className={`mb-10 grid grid-cols-1 gap-4 ${photos.length > 1 ? "sm:grid-cols-2" : ""} ${photos.length > 2 ? "lg:grid-cols-3" : ""}`}>
          {photos.map((image) => (
            <Picture key={image.src} image={image} sizes="(min-width: 1024px) 400px, (min-width: 640px) 50vw, 100vw" className="block aspect-[3/2] h-auto w-full border border-[var(--lc-border)] object-cover" />
          ))}
        </div>
      )}
      {/* Wide banners and livery drawings at their own shape, never cropped into a 3:2 box. */}
      {banners.length > 0 && (
        <div className={`mb-10 grid grid-cols-1 gap-4 ${banners.length > 1 ? "sm:grid-cols-2" : ""}`}>
          {banners.map((image) => (
            <Picture key={image.src} image={image} sizes="(min-width: 640px) 50vw, 100vw" className="block h-auto w-full border border-[var(--lc-border)]" />
          ))}
        </div>
      )}
      {section.links.length > 0 && (
        <ul className="m-0 list-none border-t border-[var(--lc-border)] p-0">
          {section.links.map((link) => (
            <li key={link.href} className="border-b border-[var(--lc-border)]">
              <a
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="group grid grid-cols-[1fr_auto] items-center gap-4 py-5 no-underline transition-colors hover:bg-[var(--lc-elevated)]/60 sm:grid-cols-[8rem_1fr_auto] sm:px-4"
              >
                <span className="lc-label hidden text-[var(--lc-muted)] sm:block">{link.kind}</span>
                <span className="lc-row-title font-semibold text-[var(--lc-steel)] group-hover:text-[var(--lc-text)]">{link.label}</span>
                <span aria-hidden="true" className="text-[var(--lc-accent)] transition-transform group-hover:translate-x-1">
                  →
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

export function ConceptSection({ section }: { section: ProposalSection }) {
  switch (section.kind) {
    case "offers":
      return <Offers section={section} />;
    case "story":
      return <Story section={section} />;
    case "schedule":
      return <Schedule section={section} />;
    case "media":
      return <Media section={section} />;
  }
}
