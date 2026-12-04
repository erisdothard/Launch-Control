import { SkeletonHeader, SkeletonPage, SkeletonRows } from "@/components/ui/Skeleton";

// Shown the instant a tab is clicked, while the server gathers that page. Every CRM page is live
// data, so without this the old page just sat there until the new one was ready. The heavier
// screens (Today, Inbox, Leads, Campaigns, Lead Gen) have their own, shaped like themselves.
export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonHeader />
      <SkeletonRows />
    </SkeletonPage>
  );
}
