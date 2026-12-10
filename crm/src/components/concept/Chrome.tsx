import Image from "next/image";
import type { ReactNode } from "react";
import type { ProposalImage } from "@/lib/proposals/schema";
import { CONCEPT_COPY } from "@/lib/proposals/copy";

// Shared pieces of the Build proposal pages, ported from the website's components
// (web/src/components/ui: LiveryStripe, Frame, Rule; sections: the 5/7 title + lede split).

/** The livery stripe, in whichever colours the page root sets (concept.css .lc-stripe). */
export function Stripe({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`lc-stripe ${className}`}>
      <span />
      <span />
      <span />
    </div>
  );
}

/** The never-fabricate marker: shown on anything not yet confirmed by the client. */
export function ToConfirm() {
  return <span className="lc-confirm">{CONCEPT_COPY.toConfirm}</span>;
}

/** A small corner tag: the concept is a draft, never the company's live site. It carries no name of ours. */
export function DraftTag() {
  return (
    <p role="note" className="lc-draft" title={CONCEPT_COPY.draftNote}>
      {CONCEPT_COPY.draft}
    </p>
  );
}

interface SectionHeadProps {
  id: string;
  title: string;
  intro?: string;
  index?: number;
  /** Richer content for the right-hand column (several paragraphs), in place of the one-line intro. */
  aside?: ReactNode;
  /**
   * "split" is the proposal page's own head (stripe and title left, lede right). "stack" is the
   * concept site's: a short accent rule, the title, the lede under it. No stripe, no numerals.
   */
  layout?: "split" | "stack";
}

export function SectionHead({ id, title, intro, index, aside, layout = "split" }: SectionHeadProps) {
  if (layout === "stack") {
    return (
      <div className="mb-8 flex max-w-[52rem] flex-col gap-4">
        <h2 id={`${id}-title`} className="lc-display">
          {title}
        </h2>
        {aside ? <div className="flex flex-col gap-5">{aside}</div> : null}
        {!aside && intro ? <p className="lc-lead max-w-[60ch] text-[var(--lc-muted)]">{intro}</p> : null}
      </div>
    );
  }
  return (
    <div className="mb-10 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-12">
      <div className="lg:col-span-5">
        <Stripe className="mb-6" />
        {index !== undefined && (
          // Numerals are accent text: the stripe's ember colours never carry text (DESIGN.md).
          <p className="lc-label mb-3 tabular-nums text-[var(--lc-accent)]">
            {String(index + 1).padStart(2, "0")}
          </p>
        )}
        <h2 id={`${id}-title`} className="lc-display">
          {title}
        </h2>
      </div>
      {aside ? <div className="flex flex-col gap-6 lg:col-span-7">{aside}</div> : null}
      {!aside && intro ? <p className="lc-lead max-w-[60ch] text-[var(--lc-muted)] lg:col-span-7 lg:self-end">{intro}</p> : null}
    </div>
  );
}

interface SectionProps {
  id: string;
  children: ReactNode;
  tone?: "bg" | "surface";
}

export function Section({ id, children, tone = "bg" }: SectionProps) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={`lc-section scroll-mt-16 border-t border-[var(--lc-border)] ${tone === "surface" ? "bg-[var(--lc-surface)]" : ""}`}>
      <div className="lc-section-inner mx-auto max-w-[75rem] px-6 py-16 lg:px-12 lg:py-20">{children}</div>
    </section>
  );
}

interface PictureProps {
  image: ProposalImage;
  sizes: string;
  className?: string;
  priority?: boolean;
  fill?: boolean;
  /** Load with the page instead of on scroll: for a framed capture that would show an empty frame. */
  eager?: boolean;
}

/** A client image from the proposal-assets bucket, with its real dimensions (no layout shift). */
export function Picture({ image, sizes, className = "", priority = false, fill: cover = false, eager = false }: PictureProps) {
  const loading = eager && !priority ? "eager" : undefined;
  if (cover) return <Image src={image.src} alt={image.alt} fill sizes={sizes} priority={priority} loading={loading} className={className} />;
  return <Image src={image.src} alt={image.alt} width={image.width} height={image.height} sizes={sizes} priority={priority} loading={loading} className={className} />;
}

/** Desktop capture in a thin window frame (web Frame.tsx BrowserFrame). */
export function BrowserFrame({ image, sizes, label }: { image: ProposalImage; sizes: string; label?: string }) {
  return (
    <figure className="m-0 overflow-hidden border border-[var(--lc-border)] bg-[var(--lc-surface)]">
      <div className="flex items-center gap-1.5 border-b border-[var(--lc-border)] px-3 py-2" aria-hidden="true">
        <span className="h-2 w-2 rounded-full bg-[var(--lc-border)]" />
        <span className="h-2 w-2 rounded-full bg-[var(--lc-border)]" />
        <span className="h-2 w-2 rounded-full bg-[var(--lc-border)]" />
        {label ? <span className="lc-label ml-3 text-[11px] text-[var(--lc-subtle)]">{label}</span> : null}
      </div>
      <Picture image={image} sizes={sizes} eager className="block h-auto w-full" />
    </figure>
  );
}

/** Phone capture in a drawn iPhone (web Frame.tsx PhoneFrame). */
export function PhoneFrame({ image, sizes, className = "" }: { image: ProposalImage; sizes: string; className?: string }) {
  return (
    <figure className={`lc-phone m-0 ${className}`}>
      <div className="lc-phone__body">
        <div className="lc-phone__screen">
          <div className="lc-phone__status" aria-hidden="true">
            <span className="lc-phone__island" />
          </div>
          <Picture image={image} sizes={sizes} eager className="block h-auto w-full" />
        </div>
      </div>
    </figure>
  );
}
