import type { Metadata } from "next";
import "@/components/concept/concept.css";

// Build proposal pages (/p/<token>, /p/<token>/proposal): public, no login (the proxy only guards
// /admin), private by an unguessable token, never indexed, and the token never leaves in a Referer.
export const metadata: Metadata = {
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  referrer: "no-referrer",
};

export default function ProposalLayout({ children }: { children: React.ReactNode }) {
  return children;
}
