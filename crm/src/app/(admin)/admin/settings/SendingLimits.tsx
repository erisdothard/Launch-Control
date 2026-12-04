import SendingLimitsSection from "./SendingLimitsSection";
import { DEFAULT_MAILBOX_LIMITS } from "@/lib/email/mailboxCap";
import { teamTodayISO } from "@/lib/leads/followUp";
import { getSendingAccounts } from "@/lib/store/campaigns";
import { getMailboxLimits, getSendingHealth, getSendingStatus, getSendSettings, HEALTH_DAYS } from "@/lib/store/sendSettings";

/** Loads what the Autopilot tab's sending section shows. Server component; the controls are in SendingLimitsSection. */
export default async function SendingLimits() {
  const [accounts, limits, settings, status, health] = await Promise.all([
    getSendingAccounts().catch(() => []),
    getMailboxLimits(),
    getSendSettings(),
    getSendingStatus(),
    getSendingHealth(),
  ]);
  return (
    <SendingLimitsSection
      accounts={accounts.map((a) => ({ id: a.id, address: a.address, limits: limits.get(a.id) ?? DEFAULT_MAILBOX_LIMITS }))}
      window={settings.window}
      batch={{ maxLeads: settings.batchMaxLeads, note: settings.batchNote }}
      halted={status.halted}
      haltUnknown={status.haltUnknown}
      haltReasons={status.haltReasons}
      dns={status.dns}
      health={health}
      healthDays={HEALTH_DAYS}
      today={teamTodayISO()}
      lookbackDays={settings.syncLookbackDays}
    />
  );
}
