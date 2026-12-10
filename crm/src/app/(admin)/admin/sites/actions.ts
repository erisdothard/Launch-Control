"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { currentCrmUserEmail } from "@/lib/email/session";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo/mode";
import { SITES_COPY } from "@/lib/sites/copy";
import { cleanCompany, cleanSourceUrl } from "@/lib/sites/sites";

// The Sites page: add or remove a hand-built site. Nothing here sends anything.

type Result = { ok: true } | { ok: false; error: string };

const E = SITES_COPY.errors;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const UNIQUE_VIOLATION = "23505";

async function db(): Promise<SupabaseClient> {
  return (await createServerSupabaseClient()) as unknown as SupabaseClient;
}

export async function addSiteAction(input: { company: string; source: string }): Promise<Result> {
  const by = await currentCrmUserEmail();
  if (!by) return { ok: false, error: E.signIn };
  if (isDemoMode()) return { ok: false, error: E.demo };
  const company = cleanCompany(input?.company);
  if (!company) return { ok: false, error: E.company };
  const source = cleanSourceUrl(input?.source);
  if (!source) return { ok: false, error: E.source };
  const supabase = await db();
  // The lead with exactly this company name, when there is one, so the row links to it.
  const { data: lead } = await supabase.from("leads").select("id").eq("business_name", company).limit(1).maybeSingle();
  const { error } = await supabase
    .from("sites")
    .insert({ slug: source.slug, company, source_url: source.sourceUrl, lead_id: (lead?.id as string | undefined) ?? null, created_by: by });
  if (error) {
    if (error.code === UNIQUE_VIOLATION) return { ok: false, error: E.taken };
    console.error("[sites] not added", error.message);
    return { ok: false, error: E.failed };
  }
  revalidatePath("/admin/sites");
  return { ok: true };
}

export async function removeSiteAction(id: string): Promise<Result> {
  if (!(await currentCrmUserEmail())) return { ok: false, error: E.signIn };
  if (typeof id !== "string" || !UUID.test(id)) return { ok: false, error: E.failed };
  const { error } = await (await db()).from("sites").delete().eq("id", id);
  if (error) {
    console.error("[sites] not removed", error.message);
    return { ok: false, error: E.failed };
  }
  revalidatePath("/admin/sites");
  return { ok: true };
}
