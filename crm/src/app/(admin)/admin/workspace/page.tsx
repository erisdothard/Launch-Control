import Link from "next/link";
import AdminHeader from "@/components/admin/AdminHeader";
import LocalDate from "@/components/admin/LocalDate";
import UserAvatar from "@/components/admin/UserAvatar";
import { currentTeamMember } from "@/lib/auth/member";
import { getCompanyInfo } from "@/lib/store/company";
import { getTeam } from "@/lib/store/team";
import { emailConfig } from "@/lib/email/config";
import { isDemoMode } from "@/lib/demo/mode";
import { shownLogin, shownSendingDomain } from "@/lib/demo/shownDomain";

// Workspace Settings (Setup): who can sign in to this CRM, and the way to the settings that don't
// have a Setup page of their own. One business per CRM, so "workspace" is simply this CRM; there
// is nothing to switch between and nothing here creates or removes people.

const LINKS = [
  { href: "/admin/settings?tab=profile", label: "Your profile", about: "Your picture, and which menu layout you use." },
  { href: "/admin/settings?tab=appearance", label: "Colours", about: "The background and highlight colour, for your login only." },
  { href: "/admin/update-password", label: "Change password", about: "Set a new password for your login." },
  { href: "/admin/activity", label: "Activity log", about: "A record of what has been done in the CRM, and by whom." },
];

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

export default async function WorkspacePage() {
  const [me, company, team] = await Promise.all([currentTeamMember(), getCompanyInfo(), getTeam()]);
  // Without the team list (the client demo can't read it) the page still shows the person looking at it.
  const people = team ?? (me ? [{ email: me.email, addedAt: "", avatarPath: null }] : []);
  const count = NUMBER_WORDS[people.length] ?? String(people.length);
  // On the client demo the visitor's login is a real account that only exists to open the demo.
  // It is shown at the demo company's own domain, so the page never names the real one.
  const demo = isDemoMode();
  const demoDomain = demo ? shownSendingDomain({ demo, configured: emailConfig.sendingDomain, addresses: [company.email] }) : null;

  return (
    <>
      <AdminHeader
        title="Workspace Settings"
        subtitle={team ? `${count} ${people.length === 1 ? "person has" : "people have"} access to ${company.name || "this CRM"}. Everyone signs in with their own email and sees the same data.` : "Who can sign in to this CRM, and the rest of your settings."}
      />

      <div className="max-w-[1100px] space-y-8">
        <section aria-labelledby="ws-people">
          <h2 id="ws-people" className="mb-1 text-[18px] font-semibold">
            People with access
          </h2>
          <p className="mb-3 max-w-2xl text-[15px] text-[var(--color-text-muted)]">Access is by invitation. To add or remove someone, ask the person who looks after this CRM for you.</p>
          <ul className="card">
            {people.map((p) => (
              <li key={p.email} className="flex items-center gap-4 border-t border-[var(--color-border)] px-5 py-4 first:border-t-0 sm:px-7">
                <UserAvatar email={p.email} size="md" />
                <div className="min-w-0 flex-1">
                  <p className="text-[16px] font-medium break-all text-[var(--color-text)]">
                    {shownLogin(p.email, demo, demoDomain)}
                    {me?.email === p.email && <span className="ml-2 text-[14px] font-normal whitespace-nowrap text-[var(--color-text-dim)]">You</span>}
                  </p>
                  {p.addedAt && (
                    <p className="text-[15px] text-[var(--color-text-dim)]">
                      Given access <LocalDate iso={p.addedAt} options={{ month: "short", day: "numeric", year: "numeric" }} />
                    </p>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {!team && <p className="mt-3 text-[15px] text-[var(--color-text-dim)]">The full list of people isn&apos;t available on this copy of the CRM, so only your own login is shown.</p>}
        </section>

        <section aria-labelledby="ws-company">
          <h2 id="ws-company" className="mb-3 text-[18px] font-semibold">
            The business
          </h2>
          <div className="card flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
            <div className="min-w-0">
              <p className="text-[16px] font-medium text-[var(--color-text)]">{company.name || "No company name yet"}</p>
              <p className="text-[15px] break-all text-[var(--color-text-muted)]">{company.email || "No contact email yet"}</p>
            </div>
            <Link href="/admin/settings?tab=company" className="btn btn-secondary btn-sm shrink-0 self-start sm:self-center">
              Business profile
            </Link>
          </div>
        </section>

        <section aria-labelledby="ws-more">
          <h2 id="ws-more" className="mb-3 text-[18px] font-semibold">
            More settings
          </h2>
          <ul className="card grid grid-cols-1 overflow-hidden md:grid-cols-2">
            {LINKS.map((l) => (
              <li key={l.href} className="border-t border-[var(--color-border)] first:border-t-0 md:[&:nth-child(2)]:border-t-0 md:odd:border-r">
                <Link href={l.href} className="block h-full px-5 py-4 duration-[var(--duration-fast)] hover:bg-[var(--color-bg-hover)] focus-visible:-outline-offset-2 active:bg-[var(--color-bg-secondary)] sm:px-7">
                  <span className="block text-[16px] font-medium text-[var(--color-text)]">{l.label}</span>
                  <span className="mt-0.5 block text-[15px] text-[var(--color-text-muted)]">{l.about}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
