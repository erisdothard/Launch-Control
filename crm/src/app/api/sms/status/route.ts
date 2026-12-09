import { NextResponse, type NextRequest } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { field } from "@/lib/sms/signature";
import { verifyTwilioWebhook } from "@/lib/sms/webhook";

// Twilio's delivery status callback for every text the CRM sends (StatusCallback, set per message in
// lib/sms/twilio.ts). Signature checked first; then the sms_messages row with that MessageSid gets
// the new status, and the error code when Twilio gives one. Callbacks can arrive out of order, so a
// final status (delivered, undelivered, failed) is never moved back to an earlier one.

const FINAL = new Set(["delivered", "undelivered", "failed", "read", "canceled"]);
const STATUS = /^[a-z_]{2,30}$/;
const SID = /^(SM|MM)[0-9a-f]{32}$/;

export async function POST(request: NextRequest) {
  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "not configured" }, { status: 503 });
  const verified = await verifyTwilioWebhook(request, admin);
  if (!verified.ok) return NextResponse.json({ error: verified.error }, { status: verified.status });

  const sid = field(verified.params, "MessageSid");
  const status = field(verified.params, "MessageStatus").toLowerCase();
  const errorCode = field(verified.params, "ErrorCode");
  if (!SID.test(sid) || !STATUS.test(status)) return new NextResponse(null, { status: 204 });

  const db = admin as unknown as SupabaseClient;
  const { data, error } = await db.from("sms_messages").select("id, status").eq("provider_sid", sid).maybeSingle();
  if (error) return NextResponse.json({ error: "lookup failed" }, { status: 500 });
  const row = data as { id: string; status: string } | null;
  if (!row || (FINAL.has(row.status) && !FINAL.has(status))) return new NextResponse(null, { status: 204 });

  const { error: updateError } = await db
    .from("sms_messages")
    .update({
      status,
      updated_at: new Date().toISOString(),
      ...(errorCode && /^\d{1,6}$/.test(errorCode) && { error: `Twilio error ${errorCode} (twilio.com/docs/api/errors/${errorCode})` }),
    })
    .eq("id", row.id);
  if (updateError) return NextResponse.json({ error: "not saved" }, { status: 500 });
  return new NextResponse(null, { status: 204 });
}
