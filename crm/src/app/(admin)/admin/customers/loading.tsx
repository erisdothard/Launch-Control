import { Bone, SkeletonHeader, SkeletonPage } from "@/components/ui/Skeleton";

// Customers while they load: the title, then the list with its four columns.
export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonHeader lede actions={1} />
      <div aria-hidden="true" className="card divide-y divide-[var(--color-border)] px-4 sm:px-6">
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="flex items-center gap-6 py-5">
            <Bone className="h-9 w-9 shrink-0 rounded-full" />
            <div className="min-w-0 flex-1">
              <Bone className={`h-4 max-w-full ${row % 2 ? "w-44" : "w-56"}`} />
              <Bone className="mt-2.5 h-3.5 w-40 max-w-full md:hidden" />
            </div>
            <Bone className="hidden h-4 w-52 md:block" />
            <Bone className="hidden h-4 w-20 md:block" />
            <Bone className="hidden h-4 w-28 md:block" />
          </div>
        ))}
      </div>
    </SkeletonPage>
  );
}
