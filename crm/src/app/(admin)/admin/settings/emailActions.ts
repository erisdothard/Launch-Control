"use server";

import { revalidatePath } from "next/cache";
import { emailConfig } from "@/lib/email/config";
import { currentCrmUserEmail } from "@/lib/email/session";
import { adminOrDemoClient } from "@/lib/demo/client";
import { isDemoMode } from "@/lib/demo/mode";
import { shownSendingDomain } from "@/lib/demo/shownDomain";

export type EmailSettingsResult = { ok: true } | { ok: false; error: string };

// Business addresses are always on the verified sending domain; only the local part is chosen.
export async function addBusinessAddressAction(localPart: string, displayName: string): Promise<EmailSettingsResult> {
  const user = await currentCrmUserEmail();
  if (!user) return { ok: false, error: "Sign in again." };
  const local = localPart.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{0,40}$/.test(local)) return { ok: false, error: "Use letters, numbers, dots or dashes." };
  const admin = await adminOrDemoClient();
  if (!admin) return { ok: false, error: "Server is missing its Supabase key." };
  // The client demo's addresses are at the demo company's own domain (nothing it sends leaves the
  // database); the live CRM's are on its configured sending domain, as before.
  let domain = emailConfig.sendingDomain;
  if (isDemoMode()) {
    const [{ data: company }, { data: existing }] = await Promise.all([admin.from("company_info").select("email").maybeSingle(), admin.from("email_accounts").select("address").limit(50)]);
    const demoDomain = shownSendingDomain({ demo: true, configured: emailConfig.sendingDomain, addresses: [...(existing ?? []).map((a) => a.address), company?.email] });
    if (!demoDomain) return { ok: false, error: "Add the company's email under Company first, so the address can use its domain." };
    domain = demoDomain;
  }
  const { error } = await admin.from("email_accounts").insert({
    provider: "resend",
    address: `${local}@${domain}`,
    display_name: displayName.replace(/["<>\r\n]/g, "").trim().slice(0, 80),
    connected_by: user,
  });
  if (error) return { ok: false, error: error.code === "23505" ? "That address already exists." : "Could not add it." };
  revalidatePath("/admin/settings");
  return { ok: true };
}

/**
 * A signature phone as typed ("646-942-0682", "+1 (646) 942 0682"), or blank to leave it off.
 * Returns null when it is not a phone number.
 */
function cleanPhone(value: string): string | null {
  const phone = value.replace(/\s+/g, " ").trim();
  if (!phone) return "";
  if (phone.length > 30 || !/^\+?[0-9 ().-]+$/.test(phone)) return null;
  const digits = phone.replace(/\D/g, "").length;
  return digits >= 7 && digits <= 15 ? phone : null;
}

/** From name on outgoing mail, plus the person, title and phone that sign it. */
export async function setDisplayNameAction(
  accountId: string,
  displayName: string,
  signatureTitle: string,
  signatureName = "",
  signaturePhone?: string,
  signatureLines?: string
): Promise<EmailSettingsResult> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again." };
  const phone = signaturePhone === undefined ? undefined : cleanPhone(signaturePhone);
  if (phone === null) return { ok: false, error: "That phone number doesn't look right. Use digits, like 646-942-0682." };
  const admin = await adminOrDemoClient();
  if (!admin) return { ok: false, error: "Server is missing its Supabase key." };
  const { error } = await admin
    .from("email_accounts")
    .update({
      display_name: displayName.replace(/["<>\r\n]/g, "").trim().slice(0, 80),
      signature_name: signatureName.replace(/[<>\r\n]/g, "").trim().slice(0, 80),
      signature_title: signatureTitle.replace(/[<>\r\n]/g, "").trim().slice(0, 120),
      ...(phone === undefined ? {} : { signature_phone: phone }),
      // Small print: at most 3 short lines, no markup.
      ...(signatureLines === undefined
        ? {}
        : { signature_lines: signatureLines.replace(/[<>]/g, "").split(/\r?\n/).map((l) => l.trim().slice(0, 120)).filter(Boolean).slice(0, 3).join("\n") }),
    })
    .eq("id", accountId);
  if (error) return { ok: false, error: "Could not save." };
  revalidatePath("/admin/settings");
  return { ok: true };
}

export async function removeEmailAccountAction(accountId: string): Promise<EmailSettingsResult> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again." };
  const admin = await adminOrDemoClient();
  if (!admin) return { ok: false, error: "Server is missing its Supabase key." };
  // Disabled, not deleted: past messages keep their sender.
  const { error } = await admin.from("email_accounts").update({ status: "disabled" }).eq("id", accountId);
  if (error) return { ok: false, error: "Could not remove it." };
  revalidatePath("/admin/settings");
  return { ok: true };
}
