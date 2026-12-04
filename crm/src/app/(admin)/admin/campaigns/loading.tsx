import { Bone, SkeletonHeader, SkeletonPage } from "@/components/ui/Skeleton";

// Campaigns while they load: the title and a few campaign cards.
export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonHeader lede actions={1} />
      <div className="flex flex-col gap-4">
        {[0, 1, 2].map((i) => (
          <div key={i} aria-hidden="true" className="card p-5 sm:p-6">
            <div className="flex items-center justify-between gap-4">
              <Bone className="h-5 w-64 max-w-full" />
              <Bone className="h-6 w-24 rounded-[var(--radius-pill)]" />
            </div>
            <Bone className="mt-4 h-4 w-full max-w-xl" />
            <Bone className="mt-2.5 h-4 w-2/3 max-w-md" />
          </div>
        ))}
      </div>
    </SkeletonPage>
  );
}
