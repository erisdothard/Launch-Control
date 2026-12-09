"use server";

import { revalidatePath } from "next/cache";
import { currentCrmUserEmail } from "@/lib/email/session";
import { smsServerNotReady } from "@/lib/sms/twilio";
import { smsMissing, validateSmsSettings } from "@/lib/sms/settingsCheck";
import { getIntakeSmsState, setIntakeSmsEnabled, updateIntakeSmsSettings } from "@/lib/store/smsSettings";

// Settings > Lead intake > Texting (dealer product, step 4). The switch refuses to go on until the
// server has its Twilio keys and the intake point has a dealer name, a registered number and the
// privacy and SMS terms links the consent wording points to; it says which are missing.

type Result = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_READY = "Texting needs the database update (migration 20261208000006) first.";
const NOT_SAVED = "Couldn't save that. Nothing changed. Try again in a moment.";
const GONE = "That intake address doesn't exist any more. Reload the page.";

function missingColumn(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "42703" || code === "PGRST204";
}

const sentence = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

export async function setIntakeSmsAction(id: string, on: boolean): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change this." };
  if (typeof id !== "string" || !UUID.test(id) || typeof on !== "boolean") return { ok: false, error: "That intake address doesn't exist." };
  try {
    if (on) {
      const server = smsServerNotReady();
      if (server) return { ok: false, error: `${server} Texting stays off until then.` };
      const current = await getIntakeSmsState(id);
      if (!current) return { ok: false, error: GONE };
      const missing = smsMissing(current.sms, current.dealerName);
      if (missing.length) return { ok: false, error: `Save ${sentence(missing)} first.` };
    }
    if (!(await setIntakeSmsEnabled(id, on))) return { ok: false, error: GONE };
    revalidatePath("/admin/settings");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: missingColumn(err) ? NOT_READY : NOT_SAVED };
  }
}

export async function saveIntakeSmsSettingsAction(id: string, input: unknown): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change this." };
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, error: "That intake address doesn't exist." };
  const checked = validateSmsSettings(input);
  if (!checked.ok) return checked;
  try {
    const current = await getIntakeSmsState(id);
    if (!current) return { ok: false, error: GONE };
    // Texting can't stay on without what it needs: it goes off (the screen says so).
    const disable = current.sms.enabled && smsMissing(checked.settings, current.dealerName).length > 0;
    if (!(await updateIntakeSmsSettings(id, checked.settings, { disable }))) return { ok: false, error: GONE };
    revalidatePath("/admin/settings");
    return { ok: true };
  } catch (err) {
    return { ok: false, error: missingColumn(err) ? NOT_READY : NOT_SAVED };
  }
}
