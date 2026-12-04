import Link from "next/link";
import AdminHeader from "@/components/admin/AdminHeader";
import LocalDate from "@/components/admin/LocalDate";
import { gmailEnabled, outlookEnabled, resendEnabled, emailConfig } from "@/lib/email/config";
import { getIntegrations } from "@/lib/store/integrations";
import type { EmailAccount } from "@/lib/store/messages";
import { isDemoMode } from "@/lib/demo/mode";
import { shownSendingDomain } from "@/lib/demo/shownDomain";

// Integrations (Setup): what this CRM is connected to right now, read from the records it already
// keeps. It lists; it does not connect. Mailboxes are connected under Email Accounts, and a service
// that isn't listed here is not connected.

const PROVIDER: Record<EmailAccount["provider"], string> = { outlook: "Outlook", gmail: "Gmail", resend: "Business address" };

function accountStatus(a: EmailAccount): { label: string; tone: string } {
  if (a.status === "active") return { label: "Connected", tone: "text-[var(--color-success)]" };
  if (a.status === "needs_reconnect") return { label: "Needs reconnecting", tone: "text-[var(--color-hot)]" };
  return { label: "Turned off", tone: "text-[var(--color-text-dim)]" };
}

function Dot({ tone }: { tone: string }) {
  return <span aria-hidden="true" className={`mt-[9px] h-2 w-2 shrink-0 rounded-full bg-current ${tone}`} />;
}

const ROW = "flex flex-col gap-1 border-t border-[var(--color-border)] px-5 py-4 first:border-t-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6 sm:px-7";

export default async function IntegrationsPage() {
  const { accounts, workerLastSeen } = await getIntegrations();
  const working = accounts.filter((a) => a.status === "active").length;
  const stopped = accounts.filter((a) => a.status === "needs_reconnect").length;
  // The live CRM names its sending domain. The demo names the demo company's own, from its own
  // mailboxes (a business address first), and never the real one.
  const businessDomain = shownSendingDomain({
    demo: isDemoMode(),
    configured: emailConfig.sendingDomain,
    addresses: [...accounts.filter((a) => a.provider === "resend"), ...accounts].map((a) => a.address),
  });
  const services = [
    { name: "Outlook (Microsoft 365)", on: outlookEnabled(), does: "Sends from an Outlook mailbox and brings its mail into the Inbox." },
    { name: "Gmail", on: gmailEnabled(), does: "Sends from a Gmail or Google Workspace mailbox." },
    { name: "Business address", on: resendEnabled(), does: businessDomain ? `Sends from an address at ${businessDomain}.` : "Sends from an address at the company's own domain." },
  ];

  const subtitle =
    accounts.length === 0
      ? "Nothing is connected yet. Connect a mailbox under Email Accounts and it will show here."
      : stopped > 0
        ? "A mailbox has stopped and needs reconnecting. Everything this CRM is connected to is listed below."
        : working === 1
          ? "One mailbox is connected and working. Everything this CRM is connected to is listed below."
          : "Everything this CRM is connected to, and whether each connection is working.";

  return (
    <>
      <AdminHeader
        title="Integrations"
        subtitle={subtitle}
        actions={
          <Link href="/admin/settings?tab=signatures" className="btn btn-secondary">
            Email accounts
          </Link>
        }
      />

      <div className="max-w-[1100px] space-y-8">
        <section aria-labelledby="int-mailboxes">
          <h2 id="int-mailboxes" className="mb-3 text-[18px] font-semibold">
            Mailboxes
          </h2>
          {accounts.length === 0 ? (
            <p className="well px-5 py-4 text-[15px] text-[var(--color-text-muted)] sm:px-7">No mailbox is connected.</p>
          ) : (
            <ul className="card">
              {accounts.map((a) => {
                const status = accountStatus(a);
                return (
                  <li key={a.id} className={ROW}>
                    <div className="flex min-w-0 items-start gap-3">
                      <Dot tone={status.tone} />
                      <div className="min-w-0">
                        <p className="text-[16px] font-medium break-all text-[var(--color-text)]">{a.address}</p>
                        <p className="text-[15px] text-[var(--color-text-muted)]">
                          {PROVIDER[a.provider]}
                          {a.signatureName ? `, signs as ${a.signatureName}` : ""}
                        </p>
                        {a.status === "needs_reconnect" && a.lastError && <p className="mt-1 text-[15px] break-words text-[var(--color-text-dim)]">What the mail service said: {a.lastError}</p>}
                      </div>
                    </div>
                    <p className={`shrink-0 pl-5 text-[15px] font-medium sm:pl-0 ${status.tone}`}>{status.label}</p>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section aria-labelledby="int-services">
          <h2 id="int-services" className="mb-1 text-[18px] font-semibold">
            Mail services this CRM can use
          </h2>
          <p className="mb-3 max-w-2xl text-[15px] text-[var(--color-text-muted)]">A service has to be set up on this CRM before a mailbox of that kind can be connected.</p>
          <ul className="card">
            {services.map((s) => (
              <li key={s.name} className={ROW}>
                <div className="flex min-w-0 items-start gap-3">
                  <Dot tone={s.on ? "text-[var(--color-success)]" : "text-[var(--color-text-dim)]"} />
                  <div className="min-w-0">
                    <p className="text-[16px] font-medium text-[var(--color-text)]">{s.name}</p>
                    <p className="text-[15px] text-[var(--color-text-muted)]">{s.does}</p>
                  </div>
                </div>
                <p className={`shrink-0 pl-5 text-[15px] font-medium sm:pl-0 ${s.on ? "text-[var(--color-success)]" : "text-[var(--color-text-dim)]"}`}>{s.on ? "Set up" : "Not set up"}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="int-worker">
          <h2 id="int-worker" className="mb-3 text-[18px] font-semibold">
            Background worker
          </h2>
          <div className="card px-5 py-4 sm:px-7">
            <p className="text-[15px] text-[var(--color-text-muted)]">Finds leads, drafts replies and follow-ups, and sends what you have approved.</p>
            <p className="mt-1.5 text-[15px] text-[var(--color-text-dim)]">
              {workerLastSeen ? (
                <>
                  Last checked in <LocalDate iso={workerLastSeen} options={{ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} className="text-[var(--color-text-muted)]" />.
                </>
              ) : (
                "No check-in is recorded here."
              )}
            </p>
          </div>
        </section>
      </div>
    </>
  );
}
