import AdminHeader from "@/components/admin/AdminHeader";
import { getLeads } from "@/lib/store/leads";
import { getFacets, getRuns } from "@/lib/store/leadgen";
import { AUTOMATED_LEAD_SOURCE } from "@/lib/store/types";
import { parseLeadGenFilters } from "./filters";
import LeadGenClient from "./LeadGenClient";
import PipelineBoard from "./PipelineBoard";
import { getLeadGenPipeline, type LeadGenPipeline } from "@/lib/store/leadgenPipeline";

// The overview is extra: if it can't be read, the page still shows the search and the prospects.
async function safePipeline(): Promise<LeadGenPipeline | null> {
  try {
    return await getLeadGenPipeline();
  } catch (err) {
    console.error("lead gen pipeline unavailable", err instanceof Error ? err.message : err);
    return null;
  }
}

interface LeadGenPageProps {
  searchParams: Promise<Record<string, string | undefined>>;
}

export default async function LeadGenPage({ searchParams }: LeadGenPageProps) {
  const filters = parseLeadGenFilters(await searchParams);
  const [found, runs, facets, pipeline] = await Promise.all([
    getLeads({ detail: true, source: AUTOMATED_LEAD_SOURCE, sortByScore: true, ...filters }),
    getRuns(5),
    getFacets(),
    safePipeline(),
  ]);
  // Blocked or asked-to-stop businesses are kept (so they are never found again) but not listed.
  const prospects = found.filter((lead) => !lead.doNotContact);

  return (
    <>
      <AdminHeader
        title="Lead Gen"
      />
      {pipeline && <PipelineBoard pipeline={pipeline} />}
      <LeadGenClient prospects={prospects} runs={runs} facets={facets} filters={filters} lastBrief={pipeline?.lastBrief ?? null} />
    </>
  );
}
