import Link from "next/link";
import { isOwner } from "@/lib/auth/owner";
import { dnsSummary } from "@/lib/agents/sendingStatus";
import { getSendingStatus } from "@/lib/store/sendSettings";

/**
 * Shown at the top of every CRM page, to every user, when outgoing email is stopped or the sending
 * domain's records fail (Max's Nov 25 list, section 5: the stop used to be visible only to the
 * owner, in Ops). It says what happened in plain words. Turning sending back on stays with the
 * owner; everyone else is told who to ask. Renders nothing when all is well.
 */
export default async function SendingBanner({ userEmail }: { userEmail: string }) {
  if (!userEmail) return null;
  const status = await getSendingStatus();
  const dnsFailing = !status.dns.never && status.dns.lines.some((l) => l.state === "fail");
  if (!status.halted && !dnsFailing) return null;
  const owner = isOwner(userEmail);

  return (
    <div className="mb-5 flex flex-col gap-3">
      {status.halted && (
        <div role="alert" className="card px-5 py-4 shadow-[inset_4px_0_0_var(--color-hot)] sm:px-6">
          <p className="text-[17px] font-semibold text-[var(--color-text)]">{status.haltUnknown ? "Sending is on hold" : "Sending is stopped"}</p>
          <p className="mt-1 text-[15px] leading-relaxed text-[var(--color-text-muted)]">
            {status.haltUnknown
              ? "The CRM can't confirm that it is safe to send right now, so no email is going out: not campaigns, not follow-ups, not single emails. Nothing is lost; everything queued is still queued."
              : "A safety check stopped all outgoing email: campaigns, follow-ups and single emails. Nothing is lost; everything queued is still queued and goes out once sending is turned back on."}
          </p>
          {status.haltReasons.length > 0 && (
            <ul className="mt-2 list-disc pl-5 text-[15px] leading-relaxed text-[var(--color-text)]">
              {status.haltReasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-[15px] text-[var(--color-text-muted)]">
            {owner ? (
              <>
                Check what it found, then turn sending back on in{" "}
                <Link href="/admin/ops" className="btn-quiet text-[15px] text-[var(--color-text)]">
                  Ops
                </Link>
                .
              </>
            ) : (
              "Only the CRM owner can turn sending back on. Let them know if they haven't seen this."
            )}
          </p>
        </div>
      )}
      {dnsFailing && (
        <div role="status" className="card px-5 py-4 shadow-[inset_4px_0_0_var(--color-warm)] sm:px-6">
          <p className="text-[16px] font-semibold text-[var(--color-text)]">The sending domain needs attention</p>
          <p className="mt-1 text-[15px] leading-relaxed text-[var(--color-text-muted)]">
            {dnsSummary(status.dns)}{" "}
            <Link href="/admin/settings?tab=autopilot" className="btn-quiet text-[15px] text-[var(--color-text)]">
              See the details in Settings
            </Link>
          </p>
        </div>
      )}
    </div>
  );
}
