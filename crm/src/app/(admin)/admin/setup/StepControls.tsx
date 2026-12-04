"use client";

import { useState, useTransition } from "react";
import type { Step } from "@/lib/onboarding/steps";
import { setStepFlagAction } from "./actions";

// The two things a person can say about a step that the data can't: "skip this" and "I've checked
// this". Both can be taken back. Everything else on the checklist ticks itself.

export default function StepControls({ step }: { step: Pick<Step, "key" | "title" | "state" | "canSkip" | "needsReview"> }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  function set(kind: "skipped" | "reviewed", on: boolean) {
    setError(null);
    setNote(null);
    start(async () => {
      const result = await setStepFlagAction(kind, step.key, on);
      if (!result.ok) setError(result.error);
      else if (result.where === "browser") setNote("Kept in this browser only.");
    });
  }

  const quiet = "btn btn-secondary btn-sm";
  let control: React.ReactNode = null;
  if (step.needsReview) {
    control =
      step.state === "done" ? (
        <button type="button" className="btn-quiet text-[14px]" disabled={pending} onClick={() => set("reviewed", false)} aria-label={`Mark "${step.title}" as not checked`}>
          Undo
        </button>
      ) : (
        <button type="button" className={quiet} disabled={pending} onClick={() => set("reviewed", true)} aria-label={`Mark "${step.title}" as checked`}>
          {pending ? "Saving..." : "Mark as checked"}
        </button>
      );
  } else if (step.state === "skipped") {
    control = (
      <button type="button" className="btn-quiet text-[14px]" disabled={pending} onClick={() => set("skipped", false)} aria-label={`Bring back "${step.title}"`}>
        Bring it back
      </button>
    );
  } else if (step.canSkip && step.state === "todo") {
    control = (
      <button type="button" className={quiet} disabled={pending} onClick={() => set("skipped", true)} aria-label={`Skip "${step.title}"`}>
        {pending ? "Saving..." : "Skip this step"}
      </button>
    );
  }
  if (!control) return null;

  return (
    <>
      {control}
      {error && (
        <span role="alert" className="basis-full text-[14px] text-[var(--color-hot)]">
          {error}
        </span>
      )}
      {note && (
        <span role="status" className="basis-full text-[14px] text-[var(--color-text-dim)]">
          {note}
        </span>
      )}
    </>
  );
}
