import type { Metadata } from "next";
import type { CSSProperties } from "react";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { proposalForToken } from "@/lib/proposals/load";
import { LAUNCH_CONTROL_THEME, themeVars } from "@/lib/proposals/theme";
import { PROPOSAL_COPY, fill } from "@/lib/proposals/copy";
import ProposalView from "@/components/concept/ProposalView";

// The one-page proposal that goes with the concept. Rendered from the same row; 404 until the
// worker has written it (or for an unknown token).

interface ProposalPageProps {
  params: Promise<{ token: string }>;
}

export async function generateMetadata({ params }: ProposalPageProps): Promise<Metadata> {
  const { token } = await params;
  const found = await proposalForToken(token);
  return { title: found ? fill(PROPOSAL_COPY.preparedFor, { name: found.site.brand.name }) : PROPOSAL_COPY.metaTitle };
}

export default async function ProposalPage({ params }: ProposalPageProps) {
  await connection();
  const { token } = await params;
  const found = await proposalForToken(token);
  if (!found?.proposal) notFound();
  return (
    <div className="lc-site" style={themeVars(LAUNCH_CONTROL_THEME) as CSSProperties}>
      <ProposalView site={found.site} proposal={found.proposal} view={found.view} replyTo={found.replyTo} conceptHref={`/p/${token}`} />
    </div>
  );
}
