import { Bone, SkeletonHeader, SkeletonPage } from "@/components/ui/Skeleton";

// One campaign while it loads: the way back, the title and lede, the settings button, the bar of
// bulk actions, then the emails as cards (a draft) or the people it went to.
export default function Loading() {
  return (
    <SkeletonPage>
      <Bone className="mb-4 h-5 w-32" />
      <SkeletonHeader lede actions={2} />
      <Bone className="mb-5 h-11 w-72 max-w-full rounded-[var(--radius-md)]" />
      <div aria-hidden="true" className="card mb-4 flex items-center gap-4 px-5 py-4">
        <Bone className="h-5 w-5" />
        <Bone className="h-4 w-40" />
        <Bone className="ml-auto hidden h-9 w-32 rounded-[var(--radius-md)] sm:block" />
      </div>
      <div className="flex flex-col gap-4">
        {[0, 1].map((i) => (
          <div key={i} aria-hidden="true" className="card p-5 sm:p-6">
            <div className="flex items-start gap-3">
              <Bone className="h-5 w-5" />
              <div className="min-w-0 flex-1">
                <Bone className="h-5 w-56 max-w-full" />
                <Bone className="mt-2 h-3.5 w-44 max-w-full" />
              </div>
            </div>
            <Bone className="mt-5 h-4 w-64 max-w-full" />
            <Bone className="mt-3 h-4 w-full" />
            <Bone className="mt-2.5 h-4 w-11/12" />
            <Bone className="mt-2.5 h-4 w-2/3" />
          </div>
        ))}
      </div>
    </SkeletonPage>
  );
}
