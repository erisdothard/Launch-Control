import { Bone, SkeletonHeader, SkeletonPage, SkeletonRows } from "@/components/ui/Skeleton";

// Lead Gen while it loads: the title, the search brief, then the prospects it found.
export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonHeader lede />
      <div aria-hidden="true" className="card mb-6 p-5 sm:p-6">
        <Bone className="h-5 w-56" />
        <Bone className="mt-4 h-11 w-full rounded-[var(--radius-md)]" />
        <div className="mt-4 flex gap-3">
          <Bone className="h-11 w-40 rounded-[var(--radius-md)]" />
          <Bone className="h-11 w-28 rounded-[var(--radius-md)]" />
        </div>
      </div>
      <SkeletonRows rows={4} />
    </SkeletonPage>
  );
}
