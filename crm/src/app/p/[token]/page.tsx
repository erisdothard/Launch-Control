import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { proposalForToken } from "@/lib/proposals/load";
import { brandTheme, themeVars } from "@/lib/proposals/theme";
import { CONCEPT_COPY } from "@/lib/proposals/copy";
import { ConceptBanner } from "@/components/concept/Chrome";
import { ConceptFooter, ConceptHero, ConceptNav } from "@/components/concept/ConceptFrame";
import { ConceptSection } from "@/components/concept/Sections";
import { InquiryPanel } from "@/components/concept/InquiryDemo";

// The concept site: a redone website for one company, rendered from its proposals row in Launch
// Control's design language with the company's own name, logo, photos and colours. Read on every
// request, so Max's edits and the worker's review rounds show at once. Unknown token: 404.

interface ConceptPageProps {
  params: Promise<{ token: string }>;
}

export async function generateMetadata({ params }: ConceptPageProps): Promise<Metadata> {
  const { token } = await params;
  const found = await proposalForToken(token);
  return { title: found ? `${found.site.brand.name} · ${CONCEPT_COPY.banner}` : CONCEPT_COPY.banner };
}

export default async function ConceptPage({ params }: ConceptPageProps) {
  await connection();
  const { token } = await params;
  const found = await proposalForToken(token);
  if (!found) notFound();
  const { site } = found;
  const style = themeVars(brandTheme(site.brand.colors)) as CSSProperties;

  return (
    <div className="lc-site" style={style}>
      <ConceptBanner name={site.brand.name} />
      <ConceptNav site={site} />
      <main>
        <ConceptHero site={site} />
        {site.sections.map((section) => (
          <ConceptSection key={section.id} section={section} />
        ))}
        <InquiryPanel inquiry={site.inquiry} brandName={site.brand.name} />
      </main>
      <ConceptFooter site={site} />
    </div>
  );
}
