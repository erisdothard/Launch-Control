"use server";

import { revalidatePath } from "next/cache";
import { currentCrmUserEmail } from "@/lib/email/session";
import { INTAKE_LABEL_MAX, createIntakeEndpoint, setIntakeEndpointActive } from "@/lib/store/leadIntake";

type Result = { ok: true } | { ok: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NOT_SAVED = "Couldn't save that. Nothing changed. Try again in a moment.";

/** A new intake URL, named for the dealer or source that will post to it. */
export async function createIntakeEndpointAction(label: string): Promise<Result> {
  const email = await currentCrmUserEmail();
  if (!email) return { ok: false, error: "Sign in again to add an intake address." };
  const name = typeof label === "string" ? label.replace(/\s+/g, " ").trim() : "";
  if (!name) return { ok: false, error: "Name it after the dealer or the source, so you can tell them apart." };
  if (name.length > INTAKE_LABEL_MAX) return { ok: false, error: `Keep the name under ${INTAKE_LABEL_MAX} characters.` };
  try {
    await createIntakeEndpoint(name, email);
    revalidatePath("/admin/settings");
    return { ok: true };
  } catch {
    return { ok: false, error: NOT_SAVED };
  }
}

/** Turns an intake URL off (anything posting to it is refused) or back on. */
export async function setIntakeEndpointActiveAction(id: string, active: boolean): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: "Sign in again to change this." };
  if (typeof id !== "string" || !UUID.test(id) || typeof active !== "boolean") return { ok: false, error: "That intake address doesn't exist." };
  try {
    const found = await setIntakeEndpointActive(id, active);
    if (!found) return { ok: false, error: "That intake address doesn't exist any more. Reload the page." };
    revalidatePath("/admin/settings");
    return { ok: true };
  } catch {
    return { ok: false, error: NOT_SAVED };
  }
}
