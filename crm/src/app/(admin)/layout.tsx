import { after } from "next/server";
import { cookies } from "next/headers";
import AdminShell from "@/components/admin/AdminShell";
import { NAV_COOKIE } from "@/lib/nav/collapse";
import { getTheme } from "@/lib/store/theme";
import SchemeSync from "@/components/ui/SchemeSync";
import { themeCss } from "@/lib/theme/theme";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { roleFromUser } from "@/lib/auth/roles";
import { getCompanyInfo } from "@/lib/store/company";
import { getUnreadCount } from "@/lib/store/messages";
import { getPendingDraftCount } from "@/lib/store/drafts";
import { getApprovalCounts } from "@/lib/store/campaigns";
import { isDemoMode } from "@/lib/demo/mode";
import { readDemoState } from "@/lib/demo/seed";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getNavOrder } from "@/lib/store/navOrder";
import { syncOutlookIfDue } from "@/lib/email/outlookSync";
import SendingBanner from "@/components/admin/SendingBanner";
import { getTeam } from "@/lib/store/team";
import { getMyPrefs } from "@/lib/store/prefs";
import { getMySetup } from "@/lib/store/onboarding";
import { navLayoutOf } from "@/lib/prefs/uiPrefs";
import { avatarUrl } from "@/lib/profile/avatar";

// The CRM is always live, per-request data — there is nothing to prerender.
export const dynamic = "force-dynamic";

// The demo deployment keeps its walkthrough step in the demo schema; the real CRM has none.
async function demoState(): Promise<{ step: number } | null> {
  if (!isDemoMode()) return null;
  const db = createServiceRoleClient() ?? (await createServerSupabaseClient());
  return { step: (await readDemoState(db)).step };
}

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const navCollapsed = (await cookies()).get(NAV_COOKIE)?.value === "collapsed";
  const role = roleFromUser(user);
  // New mail is pulled in after the page is sent (at most every 90s), so it never slows a load.
  if (user && !isDemoMode()) after(() => syncOutlookIfDue());
  const [company, unread, drafts, approvals, demo, navOrder, theme, team, prefs] = await Promise.all([
    getCompanyInfo(),
    user ? getUnreadCount() : Promise.resolve(0),
    user ? getPendingDraftCount() : Promise.resolve(0),
    user ? getApprovalCounts().then((a) => a.batches + a.campaigns).catch(() => 0) : Promise.resolve(0),
    demoState(),
    getNavOrder(user?.email),
    getTheme(user?.email),
    user ? getTeam() : Promise.resolve(null),
    getMyPrefs(user?.email),
  ]);
  // The Main / Setup menu is opt-in per person; everyone else gets the classic menu and none of its queries.
  const navLayout = user ? navLayoutOf(prefs) : "classic";
  const checklist = navLayout === "setup" ? await getMySetup(user?.email) : null;
  const setup = checklist && { settled: checklist.progress.settled, total: checklist.progress.total, complete: checklist.progress.complete };
  const teamAvatars = Object.fromEntries((team ?? []).flatMap((m) => (m.avatarPath ? [[m.email, avatarUrl(m.avatarPath)!]] : [])));

  return (
    <div className="fixed inset-0 z-[100] flex bg-[var(--color-bg-primary)] text-[var(--color-text)]">
      {/* This person's colours. themeCss builds every value from parsed numbers, never raw input. */}
      {theme && <style>{themeCss(theme)}</style>}
      {theme && <SchemeSync scheme={theme.scheme ?? "dark"} />}
      <AdminShell role={role} userEmail={user?.email ?? ""} companyName={company.name} logoUrl={company.logoUrl} unread={unread} drafts={drafts} approvals={approvals} userId={user?.id ?? ""} navOrder={navOrder} demo={demo} navCollapsed={navCollapsed} navLayout={navLayout} setup={setup} teamAvatars={teamAvatars}>
        {/* Every user sees when outgoing email is stopped, and why; only the owner can turn it back on. */}
        <SendingBanner userEmail={user?.email ?? ""} />
        {children}
      </AdminShell>
    </div>
  );
}
