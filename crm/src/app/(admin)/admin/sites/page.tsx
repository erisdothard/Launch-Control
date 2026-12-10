import AdminHeader from "@/components/admin/AdminHeader";
import { SITES_COPY } from "@/lib/sites/copy";
import { listSites } from "@/lib/sites/server";
import SitesClient from "./SitesClient";

export default async function SitesPage() {
  const sites = await listSites();
  return (
    <>
      <AdminHeader title={SITES_COPY.title} subtitle={SITES_COPY.subtitle} />
      <SitesClient sites={sites} />
    </>
  );
}
