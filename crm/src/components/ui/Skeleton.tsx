// Loading placeholders, shaped like the page that is on its way so nothing jumps when it lands.
// Each block is still; a sheen slides across it (.skeleton in globals.css, transform only, and it
// stops for people who ask for reduced motion). Used by the route `loading.tsx` files.

interface BlockProps {
  className?: string;
}

/** One placeholder block. Size and shape come from the classes. */
export function Bone({ className = "" }: BlockProps) {
  return <span aria-hidden="true" className={`skeleton block ${className}`} />;
}

/** The whole placeholder: one status for screen readers, nothing inside it announced. */
export function SkeletonPage({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return (
    <div role="status" aria-label="Loading" className={className}>
      {children}
    </div>
  );
}

/** The page title block every screen opens with: livery stripe, heading, optional lede. */
export function SkeletonHeader({ lede = false, actions = 0 }: { lede?: boolean; actions?: number }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:mb-8 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <div aria-hidden="true" className="mb-4 flex h-[3px] w-24">
          <span className="flex-[5] bg-[var(--color-accent-fill)]" />
          <span className="flex-[3] bg-[var(--color-livery-orange)]" />
          <span className="flex-[2] bg-[var(--color-livery-red)]" />
        </div>
        <Bone className="h-9 w-52 sm:h-11 sm:w-64" />
        {lede && <Bone className="mt-4 h-5 w-72 max-w-full" />}
      </div>
      {actions > 0 && (
        <div className="flex gap-3">
          {Array.from({ length: actions }, (_, i) => (
            <Bone key={i} className="h-11 w-32 rounded-[var(--radius-md)]" />
          ))}
        </div>
      )}
    </div>
  );
}

/** A card of rows: avatar, a name, and something on the right. */
export function SkeletonRows({ rows = 6, avatar = true, className = "" }: { rows?: number; avatar?: boolean; className?: string }) {
  return (
    <div aria-hidden="true" className={`card divide-y divide-[var(--color-border)] overflow-hidden ${className}`}>
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex items-center gap-4 px-5 py-5">
          {avatar && <Bone className="h-9 w-9 shrink-0 rounded-full" />}
          <div className="min-w-0 flex-1">
            <Bone className={`h-4 ${row % 3 === 0 ? "w-48" : row % 3 === 1 ? "w-36" : "w-56"} max-w-full`} />
            <Bone className="mt-2.5 h-3.5 w-64 max-w-full sm:hidden" />
          </div>
          <Bone className="hidden h-4 w-56 sm:block" />
          <Bone className="hidden h-4 w-20 lg:block" />
        </div>
      ))}
    </div>
  );
}

/** A row of pill-shaped filters or tabs. */
export function SkeletonChips({ count = 4, className = "" }: { count?: number; className?: string }) {
  return (
    <div aria-hidden="true" className={`flex flex-wrap gap-2 ${className}`}>
      {Array.from({ length: count }, (_, i) => (
        <Bone key={i} className={`h-9 rounded-[var(--radius-pill)] ${i % 2 ? "w-28" : "w-36"}`} />
      ))}
    </div>
  );
}
