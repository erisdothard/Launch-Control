import Link from "next/link";
import { redirect } from "next/navigation";
import AdminHeader from "@/components/admin/AdminHeader";
import NavIcon from "@/components/admin/NavIcon";
import { currentTeamMember } from "@/lib/auth/member";
import { SETUP_ABOUT, SETUP_LIST } from "@/lib/nav/groups";
import { progressSentence, type Step, type StepState } from "@/lib/onboarding/steps";
import { navLayoutOf } from "@/lib/prefs/uiPrefs";
import { getOnboarding } from "@/lib/store/onboarding";
import { getMyPrefs } from "@/lib/store/prefs";
import StepControls from "./StepControls";

// The setup checklist (Max's Nov 25 list, section 10): the things a business needs in place before
// its first campaign, each worked out from what is actually in the CRM right now. It belongs to the
// Main / Setup menu, so someone still on the classic menu is sent back to Today.

const SEGMENT: Record<StepState, string> = {
  done: "bg-[var(--color-success)]",
  skipped: "bg-[var(--color-border-bright)]",
  todo: "bg-[var(--color-bg-secondary)]",
};

function Mark({ state, number }: { state: StepState; number: number }) {
  if (state === "done") {
    return (
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--color-success)]/15 text-[var(--color-success)]">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M3.5 8.5l3 3 6-7" />
        </svg>
        <span className="sr-only">Done</span>
      </span>
    );
  }
  if (state === "skipped") {
    return (
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--color-bg-secondary)] text-[var(--color-text-dim)]">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M4 8h8" />
        </svg>
        <span className="sr-only">Skipped</span>
      </span>
    );
  }
  return (
    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-[15px] font-semibold text-[var(--color-text-muted)] shadow-[inset_0_0_0_1px_var(--color-border-bright)] tabular">
      <span aria-hidden="true">{number}</span>
      <span className="sr-only">To do</span>
    </span>
  );
}

function StepRow({ step, number, isNext }: { step: Step; number: number; isNext: boolean }) {
  return (
    <li className="flex flex-col gap-3 border-t border-[var(--color-border)] px-5 py-5 first:border-t-0 sm:flex-row sm:items-start sm:gap-5 sm:px-7">
      <div className="flex min-w-0 flex-1 items-start gap-4">
        <Mark state={step.state} number={number} />
        <div className="min-w-0">
          <h3 className={`text-[17px] font-semibold ${step.state === "todo" ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>{step.title}</h3>
          <p className="mt-1 text-[15px] text-[var(--color-text-muted)]">{step.why}</p>
          <p className={`mt-1.5 text-[15px] break-words ${step.state === "done" ? "text-[var(--color-success)]" : "text-[var(--color-text-dim)]"}`}>{step.detail}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 pl-12 sm:max-w-[16rem] sm:justify-end sm:pl-0">
        {/* The next step's main button is the yellow one at the top of the page; rows stay quiet. */}
        <Link href={step.action.href} className="btn btn-secondary btn-sm" aria-label={isNext ? `${step.action.label} (the next step)` : undefined}>
          {step.action.label}
        </Link>
        <StepControls step={{ key: step.key, title: step.title, state: step.state, canSkip: step.canSkip, needsReview: step.needsReview }} />
      </div>
    </li>
  );
}

export default async function SetupPage() {
  const me = await currentTeamMember();
  const prefs = await getMyPrefs(me?.email);
  if (navLayoutOf(prefs) !== "setup") redirect("/admin/dashboard");
  const { steps, progress } = await getOnboarding(prefs.onboarding);
  const next = progress.next;

  return (
    <>
      <AdminHeader
        title="Setup"
        subtitle={
          progress.complete
            ? "Setup is finished. Everything here stays open, so you can change any of it when the business changes."
            : `${progressSentence(progress)} Work down the list; each step ticks itself off once the CRM has what it needs.`
        }
      />

      <div className="max-w-[1100px] space-y-8">
        {/* The hero: where things stand, and the one thing to do next. */}
        <section aria-labelledby="setup-next" className="card relative overflow-hidden p-5 pl-6 sm:p-7 sm:pl-8">
          <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-[3px] ${progress.complete ? "bg-[var(--color-success)]" : "bg-[var(--color-livery-orange)]"}`} />
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between sm:gap-8">
            <div className="min-w-0">
              <p className="text-[14px] text-[var(--color-text-dim)]">{progress.complete ? "All done" : "Next step"}</p>
              <h2 id="setup-next" className="mt-1 text-[24px] leading-tight font-semibold tracking-[-0.02em] text-[var(--color-steel)] sm:text-[28px]">
                {next ? next.title : "Your workspace is set up"}
              </h2>
              <p className="mt-2 max-w-2xl text-[16px] text-[var(--color-text-muted)]">{next ? next.why : "Company details, a working mailbox, Training and your sending settings are all in place."}</p>
            </div>
            {next ? (
              <Link href={next.action.href} className="btn btn-primary shrink-0 self-start sm:self-center">
                {next.action.label}
              </Link>
            ) : (
              <Link href="/admin/campaigns" className="btn btn-primary shrink-0 self-start sm:self-center">
                Go to Campaigns
              </Link>
            )}
          </div>
          <div className="mt-6 flex items-center gap-4">
            <div className="flex flex-1 gap-1.5" role="img" aria-label={`${progress.settled} of ${progress.total} steps done or skipped`}>
              {steps.map((s) => (
                <span key={s.key} className={`h-1.5 flex-1 rounded-full ${SEGMENT[s.state]}`} />
              ))}
            </div>
            <p className="shrink-0 text-[14px] text-[var(--color-text-dim)] tabular">
              {progress.settled} of {progress.total}
            </p>
          </div>
        </section>

        <section aria-labelledby="setup-steps">
          <h2 id="setup-steps" className="mb-3 text-[18px] font-semibold">
            The steps
          </h2>
          <ol className="card">
            {steps.map((step, i) => (
              <StepRow key={step.key} step={step} number={i + 1} isNext={next?.key === step.key} />
            ))}
          </ol>
        </section>

        <section aria-labelledby="setup-areas">
          <h2 id="setup-areas" className="mb-1 text-[18px] font-semibold">
            Everything in Setup
          </h2>
          <p className="mb-3 max-w-2xl text-[15px] text-[var(--color-text-muted)]">Setup is where you tell the CRM about your business. The pages under Main are where you work day to day.</p>
          <ul className="card grid grid-cols-1 overflow-hidden md:grid-cols-2">
            {SETUP_LIST.map((entry) => (
              <li key={entry.key} className="border-t border-[var(--color-border)] first:border-t-0 md:[&:nth-child(2)]:border-t-0 md:odd:border-r">
                <Link
                  href={entry.href}
                  className="group flex h-full items-start gap-4 px-5 py-4 transition-colors duration-[var(--duration-fast)] hover:bg-[var(--color-bg-hover)] focus-visible:-outline-offset-2 active:bg-[var(--color-bg-secondary)] sm:px-7"
                >
                  <NavIcon name={entry.key} className="mt-0.5 shrink-0 text-[var(--color-text-dim)] transition-colors group-hover:text-[var(--color-steel)]" />
                  <span className="min-w-0">
                    <span className="block text-[16px] font-medium text-[var(--color-text)]">{entry.label}</span>
                    <span className="mt-0.5 block text-[15px] text-[var(--color-text-muted)]">{SETUP_ABOUT[entry.key]}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
