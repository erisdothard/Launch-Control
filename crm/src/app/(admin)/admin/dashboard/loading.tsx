import { Bone, SkeletonChips, SkeletonPage, SkeletonRows } from "@/components/ui/Skeleton";

// Today while it loads: the greeting, the count badges, the filter, then the grouped list.
export default function Loading() {
  return (
    <SkeletonPage className="max-w-[1160px]">
      <div aria-hidden="true" className="mb-3 flex h-[3px] w-24">
        <span className="flex-[5] bg-[var(--color-accent-fill)]" />
        <span className="flex-[3] bg-[var(--color-livery-orange)]" />
        <span className="flex-[2] bg-[var(--color-livery-red)]" />
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Bone className="h-7 w-64 max-w-full" />
          <SkeletonChips count={3} className="mt-3" />
        </div>
        <div className="hidden gap-8 lg:flex">
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <Bone className="h-3.5 w-24" />
              <Bone className="mt-2 h-5 w-16" />
            </div>
          ))}
        </div>
      </div>
      <Bone className="mt-5 mb-3 h-10 w-52 rounded-[var(--radius-md)]" />
      <SkeletonRows rows={5} />
    </SkeletonPage>
  );
}
