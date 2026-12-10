import type { ProposalSection } from "@/lib/proposals/schema";
import { Picture, Section, SectionHead, ToConfirm } from "./Chrome";
import ScheduleTabs from "./ScheduleTabs";

// The concept's content sections. This is the company's site, so none of Launch Control's layout
// signatures are used: heads are stacked, offers are cards, lists carry a mark, not a numeral.

type Of<K extends ProposalSection["kind"]> = Extract<ProposalSection, { kind: K }>;

/** What they offer: one card per offer, each with its own inquiry button. */
function Offers({ section }: { section: Of<"offers"> }) {
  const cols = section.items.length === 2 || section.items.length === 4 ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3";
  // Images on every card or on none, so numbers, titles and buttons stay in line across the row.
  const pictured = section.items.every((i) => i.image);
  return (
    <Section id={section.id} tone="surface">
      <SectionHead id={section.id} title={section.title} intro={section.intro} layout="stack" />
      <ul className={`m-0 grid list-none grid-cols-1 gap-x-6 gap-y-6 p-0 ${cols}`}>
        {section.items.map((item) => (
          // Each card is a subgrid of the row's tracks: number, title, copy, points, price and button sit
          // on shared lines across the row however long each card's copy runs. Empty slots keep their row.
          <li
            key={item.title}
            className={`lc-card ${pictured ? "row-span-6" : "row-span-5"} grid grid-rows-subgrid gap-y-4 overflow-hidden p-6 lg:p-7`}
          >
            {pictured && item.image ? (
              // A drawing on white or a photo, both framed the same: one ratio across the row.
              <div className="lc-frame relative -mx-6 -mt-6 mb-2 aspect-[16/9] overflow-hidden !rounded-b-none bg-[var(--lc-elevated)] lg:-mx-7 lg:-mt-7">
                <Picture
                  image={item.image}
                  fill
                  sizes="(min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw"
                  className={item.image.width >= 2.4 * item.image.height ? "object-contain" : "object-cover"}
                />
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <h3 className="lc-title">{item.title}</h3>
              {item.confirm ? <ToConfirm /> : null}
            </div>
            {item.body ? <p className="max-w-[40ch] text-[var(--lc-muted)]">{item.body}</p> : <span aria-hidden="true" />}
            {item.points.length > 0 ? (
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {item.points.map((point) => (
                  <li key={point} className="grid grid-cols-[0.75rem_1fr] items-baseline gap-3 text-[var(--lc-text)]">
                    <span aria-hidden="true" className="h-2 w-2 translate-y-[-0.1em] rounded-full bg-[var(--lc-accent-fill)]" />
                    <span className="text-[1rem] leading-snug">{point}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <span aria-hidden="true" />
            )}
            {item.meta ? (
              <p className="border-t border-[var(--lc-border)] pt-4 font-semibold leading-snug text-[var(--lc-text)]">{item.meta}</p>
            ) : (
              <span aria-hidden="true" />
            )}
            {item.cta ? (
              <a href={item.cta.path ? `#inquire-${item.cta.path}` : "#inquire"} className="lc-btn lc-btn-primary w-full self-end sm:w-fit">
                {item.cta.label}
              </a>
            ) : (
              <span aria-hidden="true" />
            )}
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
  if (!section.image) {
    // No photo: the story sits beside the title (no empty half beside a lone heading) and the
    // highlights run across the section underneath, in columns that come out even.
    return (
      <Section id={section.id}>
        <SectionHead id={section.id} title={section.title} aside={<StoryBody section={section} />} layout="stack" />
        <Highlights section={section} across />
      </Section>
    );
  }
  // With a photo: the head across, the photo holding the left column in view beside the story.
  return (
    <Section id={section.id}>
      <SectionHead id={section.id} title={section.title} layout="stack" />
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
        <div className="lg:col-span-5">
          {/* A tight crop on the subject: a wide frame brings in other people and sponsor walls. */}
          <div className={`lc-frame relative ${section.image.height > section.image.width ? "aspect-[4/5]" : "aspect-[4/3]"} overflow-hidden lg:sticky lg:top-24`}>
            <Picture image={section.image} fill sizes="(min-width: 1024px) 440px, 100vw" className="object-cover object-[50%_30%]" />
          </div>
        </div>
        <div className="flex flex-col gap-8 lg:col-span-7">
          <StoryBody section={section} />
          <Highlights section={section} />
        </div>
      </div>
    </Section>
  );
}

/** Columns that come out even: pairs in two, threes in three, anything else in one. */
function evenColumns(count: number): string {
  if (count % 2 === 0) return "lg:grid lg:grid-cols-2 lg:gap-x-12";
  if (count % 3 === 0) return "lg:grid lg:grid-cols-3 lg:gap-x-10";
  return "";
}

/** A marked list. When every item waits on sign-off, one mark covers the list instead of a chip per row. */
function Highlights({ section, across = false }: { section: Of<"story">; across?: boolean }) {
  if (section.highlights.length === 0) return null;
  const allConfirm = section.highlights.every((h) => h.confirm);
  return (
    <div>
      {allConfirm ? (
        <div className="mb-3">
          <ToConfirm />
        </div>
      ) : null}
      <ul className={`m-0 list-none p-0 ${across ? evenColumns(section.highlights.length) : ""}`}>
        {section.highlights.map((h) => (
          <li key={h.text} className="grid grid-cols-[1rem_1fr] items-baseline gap-3 py-2.5">
            <span aria-hidden="true" className="h-2 w-2 translate-y-[-0.1em] rounded-full bg-[var(--lc-accent-fill)]" />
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
    <Section id={section.id} tone="surface">
      <SectionHead id={section.id} title={section.title} intro={section.intro} layout="stack" />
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
    <Section id={section.id}>
      <SectionHead id={section.id} title={section.title} intro={section.intro} layout="stack" />
      {photos.length > 0 && (
        <div className={`mb-10 grid grid-cols-1 gap-4 ${photos.length > 1 ? "sm:grid-cols-2" : ""} ${photos.length > 2 ? "lg:grid-cols-3" : ""}`}>
          {photos.map((image) => (
            <Picture key={image.src} image={image} sizes="(min-width: 1024px) 400px, (min-width: 640px) 50vw, 100vw" className="lc-frame block aspect-[3/2] h-auto w-full object-cover" />
          ))}
        </div>
      )}
      {/* Wide banners and livery drawings at their own shape, never cropped into a 3:2 box. */}
      {banners.length > 0 && (
        <div className={`mb-10 grid grid-cols-1 gap-4 ${banners.length > 1 ? "sm:grid-cols-2" : ""} ${banners.length === 3 ? "lg:grid-cols-3" : ""}`}>
          {banners.map((image) => (
            <Picture key={image.src} image={image} sizes="(min-width: 640px) 50vw, 100vw" className="lc-frame block h-auto w-full" />
          ))}
        </div>
      )}
      {section.links.length > 0 && (
        <ul className="lc-rows m-0 list-none border-t border-[var(--lc-border)] p-0">
          {section.links.map((link) => (
            <li key={link.href} className="lc-row border-b border-[var(--lc-border)]">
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
