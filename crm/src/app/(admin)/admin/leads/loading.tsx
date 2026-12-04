import { Bone, SkeletonChips, SkeletonHeader, SkeletonPage, SkeletonRows } from "@/components/ui/Skeleton";

// Leads while they load: the views, the search and filters, then the list.
export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonHeader actions={2} />
      <SkeletonChips count={5} className="mb-5" />
      <Bone className="mb-4 h-11 w-full max-w-sm rounded-[var(--radius-md)]" />
      <SkeletonRows rows={7} />
    </SkeletonPage>
  );
}
