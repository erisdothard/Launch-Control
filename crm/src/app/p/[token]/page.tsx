import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { proposalForToken } from "@/lib/proposals/load";
import { siteHtmlPathForToken } from "@/lib/proposals/server";
import { sitePagePath } from "@/lib/proposals/sitePage";
import { conceptTheme, conceptVars, heroLayout } from "@/lib/proposals/conceptTheme";
import { CONCEPT_COPY, fill } from "@/lib/proposals/copy";
import { CallBar, ConceptFooter, ConceptHero, ConceptNav, telHref } from "@/components/concept/ConceptFrame";
import { ConceptSection } from "@/components/concept/Sections";
import { InquiryPanel } from "@/components/concept/InquiryDemo";
import { CONCEPT_FONT_CLASSES } from "./fonts";

// The concept site: a website for one company, rendered from its proposals row as that company's
// own site: its name, logo, photos, colours, ground, type and corner shape. Nothing of Launch
// Control's shows on it; a small "Draft" tag marks it as not live. Read on every request, so Max's
// edits and the worker's review rounds show at once. Unknown token: 404.
// When the worker's page step stored a written page (site_html_path), this redirects to
// /p/<token>/site, which serves it; this template is the fallback.

interface ConceptPageProps {
  params: Promise<{ token: string }>;
}

export async function generateMetadata({ params }: ConceptPageProps): Promise<Metadata> {
  const { token } = await params;
  const found = await proposalForToken(token);
  return { title: found ? fill(CONCEPT_COPY.metaTitle, { name: found.site.brand.name }) : CONCEPT_COPY.draft };
}

export default async function ConceptPage({ params }: ConceptPageProps) {
  await connection();
  const { token } = await params;
  // Outside any try: redirect() works by throwing.
  if (await siteHtmlPathForToken(token)) redirect(sitePagePath(token));
  const found = await proposalForToken(token);
  if (!found) notFound();
  const { site } = found;
  const theme = conceptTheme(site.brand.colors, site.design);
  const style = conceptVars(theme, site.design) as CSSProperties;

  return (
    <div data-callbar={telHref(site.contact.phone) ? "" : undefined} className={`lc-site lc-concept ${theme.dark ? "lc-ground-dark" : "lc-ground-light"} ${CONCEPT_FONT_CLASSES}`} style={style}>
      <ConceptNav site={site} />
      <main>
        <ConceptHero site={site} layout={heroLayout(site.design, site.hero.image)} />
        {site.sections.map((section) => (
          <ConceptSection key={section.id} section={section} />
        ))}
        <InquiryPanel inquiry={site.inquiry} brandName={site.brand.name} />
      </main>
      <ConceptFooter site={site} />
      <CallBar phone={site.contact.phone} />
    </div>
  );
}
