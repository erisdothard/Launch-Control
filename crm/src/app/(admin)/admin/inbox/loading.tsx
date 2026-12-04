import { Bone, SkeletonHeader, SkeletonPage } from "@/components/ui/Skeleton";

// The Inbox while it loads: folders, the list of conversations, and the reading pane.
export default function Loading() {
  return (
    <SkeletonPage>
      <SkeletonHeader actions={1} />
      <div className="flex flex-col gap-5 lg:h-[calc(100dvh-12.5rem)] lg:min-h-[560px] lg:flex-row">
        <div className="hidden w-[188px] shrink-0 flex-col gap-3 xl:flex">
          <Bone className="h-11 w-full rounded-[var(--radius-md)]" />
          {[0, 1, 2, 3, 4].map((i) => (
            <Bone key={i} className="mt-2 h-5 w-28" />
          ))}
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:w-[336px] lg:shrink-0">
          <Bone className="h-11 w-full rounded-[var(--radius-md)]" />
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="flex gap-3 py-2">
              <Bone className="h-10 w-10 shrink-0 rounded-full" />
              <div className="min-w-0 flex-1">
                <Bone className="h-4 w-36" />
                <Bone className="mt-2.5 h-3.5 w-full" />
                <Bone className="mt-2 h-3.5 w-3/4" />
              </div>
            </div>
          ))}
        </div>
        <div aria-hidden="true" className="card hidden min-w-0 flex-1 p-8 lg:block">
          <Bone className="h-7 w-80 max-w-full" />
          <Bone className="mt-8 h-4 w-full" />
          <Bone className="mt-3 h-4 w-11/12" />
          <Bone className="mt-3 h-4 w-2/3" />
        </div>
      </div>
    </SkeletonPage>
  );
}
