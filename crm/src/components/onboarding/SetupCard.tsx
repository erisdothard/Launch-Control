import Link from "next/link";
import { SETUP_CHECKLIST_HREF } from "@/lib/nav/groups";
import { progressSentence, type Progress } from "@/lib/onboarding/steps";

// Today's reminder that setup isn't finished (Main / Setup menu only): where it stands, what's next,
// and the way to the checklist. It goes away by itself once every step is done or skipped.
// Its button stays quiet: Today already has its own main action.

export default function SetupCard({ progress }: { progress: Progress }) {
  if (progress.complete || !progress.next) return null;
  return (
    <section aria-label="Setup" className="card relative mb-6 flex flex-col gap-3 overflow-hidden py-4 pr-5 pl-6 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:pr-6 sm:pl-7">
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] bg-[var(--color-livery-orange)]" />
      <p className="min-w-0 text-[15px] text-[var(--color-text-muted)]">
        <span className="font-semibold text-[var(--color-text)]">Finish setting up. </span>
        {progressSentence(progress)} Next: {progress.next.title.charAt(0).toLowerCase() + progress.next.title.slice(1)}.
      </p>
      <Link href={SETUP_CHECKLIST_HREF} className="btn btn-secondary btn-sm shrink-0 self-start sm:self-center">
        Open the checklist
      </Link>
    </section>
  );
}
