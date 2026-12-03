import AdminHeader from "@/components/admin/AdminHeader";
import { listAutomaticBlocks, listSuppression } from "@/lib/store/suppression";
import { isSuppressionCategory } from "@/lib/suppression/entries";
import SuppressionClient from "./SuppressionClient";

interface SuppressionPageProps {
  searchParams: Promise<Record<string, string | undefined>>;
}

export default async function SuppressionPage({ searchParams }: SuppressionPageProps) {
  const params = await searchParams;
  const category = isSuppressionCategory(params.category) ? params.category : null;
  const search = (params.q ?? "").slice(0, 100);
  const [page, automatic] = await Promise.all([listSuppression({ category, search }), listAutomaticBlocks()]);

  return (
    <>
      <AdminHeader
        title="Do not contact"
        subtitle="Companies, websites and email addresses the CRM must not email. Add one by hand, or upload a spreadsheet of them. Every email checks this list right before it goes."
      />
      <SuppressionClient page={page} automatic={automatic} category={category} search={search} />
    </>
  );
}
