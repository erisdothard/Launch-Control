import AdminHeader from "@/components/admin/AdminHeader";
import CompanyInfoForm from "./CompanyInfoForm";
import EmailAccountsSection from "./EmailAccountsSection";
import AutomationSection from "./AutomationSection";
import SendingLimits from "./SendingLimits";
import AppearanceSection from "./AppearanceSection";
import { getTheme } from "@/lib/store/theme";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { cookies } from "next/headers";
import { BACKGROUND_PRESETS, SCHEME_COOKIE, parseScheme } from "@/lib/theme/theme";
import SettingsTabs, { type SettingsTab } from "./SettingsTabs";
import { getAutomationSettings, getAutopilotPulse } from "@/lib/store/drafts";
import { getCompanyInfo, getSignaturePhones } from "@/lib/store/company";
import { getEmailAccounts } from "@/lib/store/messages";
import { emailConfig, gmailEnabled, outlookAppOnly, outlookEnabled, resendEnabled } from "@/lib/email/config";
import ProfileSection from "./ProfileSection";
import { isDemoMode } from "@/lib/demo/mode";
import { shownSendingDomain } from "@/lib/demo/shownDomain";
import { navLayoutOf } from "@/lib/prefs/uiPrefs";
import { avatarUrl } from "@/lib/profile/avatar";
import { getMyPrefs } from "@/lib/store/prefs";
import { getTeam, memberOf } from "@/lib/store/team";

interface SettingsPageProps {
  searchParams: Promise<{ gmail?: string; outlook?: string; tab?: string }>;
}

const TABS: SettingsTab[] = ["signatures", "autopilot", "company", "appearance", "profile"];

export default async function SettingsPage({ searchParams }: SettingsPageProps) {
  const supabase = await createServerSupabaseClient();
  const [company, accounts, phones, automation, params, user] = await Promise.all([
    getCompanyInfo(),
    getEmailAccounts(),
    getSignaturePhones(),
    getAutomationSettings(),
    searchParams,
    supabase.auth.getUser().then((r) => r.data.user),
  ]);
  const [theme, team, prefs] = await Promise.all([getTheme(user?.email), getTeam(), getMyPrefs(user?.email)]);
  const avatar = avatarUrl(memberOf(team, user?.email)?.avatarPath);
  const layout = navLayoutOf(prefs);
  // With nothing saved, the scheme this browser is showing is the one to start from.
  const scheme = theme?.scheme ?? parseScheme((await cookies()).get(SCHEME_COOKIE)?.value);

  const pulse = await getAutopilotPulse(automation.followUpDays.length);
  const live = accounts.filter((a) => a.status !== "disabled");
  const broken = live.some((a) => a.status !== "active");
  const signers = live.filter((a) => a.signatureName.trim()).length;
  const initial = TABS.includes(params.tab as SettingsTab) ? (params.tab as SettingsTab) : "signatures";

  const autopilotStatus = [automation.draftReplies && "Writing replies", automation.autoSendFollowUps && "sending follow-ups"].filter(Boolean).join(", ");

  return (
    <>
      <AdminHeader title="Settings" />
      <div className="max-w-[1100px]">
        <SettingsTabs
          initial={initial}
          tabs={[
            {
              id: "signatures",
              label: "Signatures",
              status: broken ? "An address stopped sending" : signers === 1 ? "1 person signing" : `${signers} people signing`,
              alert: broken,
            },
            {
              id: "autopilot",
              label: "Autopilot",
              status: autopilotStatus ? autopilotStatus.charAt(0).toUpperCase() + autopilotStatus.slice(1) : "Everything waits for you",
            },
            { id: "company", label: "Company", status: company.name || "Name and logo" },
            { id: "appearance", label: "Colours", status: `${BACKGROUND_PRESETS.find((p) => p.value === theme?.background)?.name ?? (theme ? "Your own" : "Graphite")}, ${scheme}` },
            { id: "profile", label: "You", status: layout === "setup" ? "Main and Setup" : avatar ? "Picture added" : "Picture and menu" },
          ]}
          panels={{
            signatures: (
              <EmailAccountsSection
                accounts={accounts}
                phones={phones}
                // The demo shows the demo company's own domain, never the real sending domain.
                sendingDomain={shownSendingDomain({ demo: isDemoMode(), configured: emailConfig.sendingDomain, addresses: [...accounts.map((a) => a.address), company.email] }) ?? "your company's domain"}
                resendReady={resendEnabled()}
                gmailReady={gmailEnabled()}
                gmailResult={params.gmail ?? null}
                outlookReady={outlookEnabled()}
                outlookResult={params.outlook ?? null}
                appOnly={outlookAppOnly()}
                appMailbox={emailConfig.msAppMailbox}
              />
            ),
            autopilot: (
              <>
                <AutomationSection settings={automation} pulse={pulse} />
                <SendingLimits />
              </>
            ),
            company: <CompanyInfoForm company={company} />,
            appearance: <AppearanceSection saved={theme} scheme={scheme} />,
            profile: <ProfileSection email={user?.email ?? ""} avatar={avatar} layout={layout} avatarNote={isDemoMode() ? "Profile pictures are switched off in the demo." : null} />,
          }}
        />
      </div>
    </>
  );
}
