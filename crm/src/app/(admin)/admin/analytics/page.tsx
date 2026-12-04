import AdminHeader from "@/components/admin/AdminHeader";
import { DIMENSION_ORDER, PAGE, type Dimension } from "@/lib/analytics/definitions";
import { getAnalytics } from "@/lib/store/analytics";
import AnalyticsClient from "./AnalyticsClient";

// Analytics (Max's list, section 14): what the outreach is producing, not how much was sent.
// A ranked list from qualified lead to customer, the rates and money beside it, then the same
// results grouped by campaign, industry, message and type of prospect. Read-only.

interface AnalyticsPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function isDimension(v: unknown): v is Dimension {
  return typeof v === "string" && (DIMENSION_ORDER as string[]).includes(v);
}

export default async function AnalyticsPage({ searchParams }: AnalyticsPageProps) {
  const [params, result] = await Promise.all([searchParams, getAnalytics()]);
  const by = isDimension(params.by) ? params.by : DIMENSION_ORDER[0];

  return (
    <div className="max-w-[1204px]">
      <AdminHeader title={PAGE.title} subtitle={PAGE.subtitle} />
      {result.status === "ready" ? (
        <AnalyticsClient report={result.report} initialBy={by} />
      ) : (
        <p role="status" className="card px-6 py-6 text-[16px] text-[var(--color-text-muted)] sm:px-8">
          {result.status === "needs_setup" ? PAGE.needsSetup : PAGE.failed}
        </p>
      )}
    </div>
  );
}
