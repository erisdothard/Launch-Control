import { Bone, SkeletonPage } from "@/components/ui/Skeleton";

// One lead while it loads: the hero with the name and what to do next, then the conversation
// beside the details. Without this the list's skeleton would show for a record.
export default function Loading() {
  return (
    <SkeletonPage>
      <Bone className="mb-4 h-5 w-24" />
      <div aria-hidden="true" className="card p-6 sm:p-8">
        <div className="flex items-start gap-5">
          <Bone className="h-12 w-12 shrink-0 rounded-full" />
          <div className="min-w-0 flex-1">
            <Bone className="h-8 w-72 max-w-full" />
            <Bone className="mt-3 h-4 w-56 max-w-full" />
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <Bone className="h-11 w-36 rounded-[var(--radius-md)]" />
          <Bone className="h-11 w-28 rounded-[var(--radius-md)]" />
        </div>
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div aria-hidden="true" className="card p-6">
          <Bone className="h-5 w-40" />
          <Bone className="mt-5 h-4 w-full" />
          <Bone className="mt-2.5 h-4 w-11/12" />
          <Bone className="mt-2.5 h-4 w-3/4" />
        </div>
        <div aria-hidden="true" className="card p-6">
          <Bone className="h-5 w-28" />
          <Bone className="mt-5 h-4 w-48 max-w-full" />
          <Bone className="mt-2.5 h-4 w-40 max-w-full" />
        </div>
      </div>
    </SkeletonPage>
  );
}
