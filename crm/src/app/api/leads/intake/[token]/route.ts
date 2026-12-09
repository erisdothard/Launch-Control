import { after, NextResponse, type NextRequest } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { emailFromFields, parseInboundBody, parseInboundEmail, type InboundAttachment, type ParseResult } from "@/lib/leads/inboundLead";
import { ingestAndReply, recordInbound } from "@/lib/leads/intake";
import { INTAKE_TOKEN } from "@/lib/store/leadIntake";

// A dealer's lead sources post here: /api/leads/intake/<token>, one token per intake point
// (Settings > Lead intake; table lead_intake_endpoints). Accepts
//   * ADF XML as the raw body (application/xml or text/xml, or anything that looks like ADF),
//   * Boats Group LeadFlow JSON as the raw body (no auth on their side: the token is the secret),
//   * an inbound-email webhook: JSON (Postmark, or {from, subject, text, html, attachments}), raw
//     MIME (message/rfc822), or multipart form fields (SendGrid Inbound Parse, Mailgun routes),
//   * plain text or HTML of a lead notification email.
// The arrival is logged to inbound_leads (raw kept, SSN/DOB masked) before the answer; the CRM lead
// is made or matched right after the 200 goes out, and a new one gets its instant first reply (or a
// reply draft) there too (lib/leads/instantReply.ts). A payload that can't be read still gets a 200
// with ok:false: it is on file, and LeadFlow would otherwise resend it forever.

// The work after the 200 (saving the lead, writing and sending its first reply) runs inside this
// route's duration; a model call with retries needs more than a short default.
export const maxDuration = 300;

const MAX_BODY_BYTES = 2_000_000;
const MAX_FILES = 10;

type Db = NonNullable<ReturnType<typeof createServiceRoleClient>>;

async function activeEndpoint(admin: Db, token: string): Promise<string | null> {
  // Not in the generated Database type yet (migration 20261208000003).
  const db = admin as unknown as import("@supabase/supabase-js").SupabaseClient;
  const { data, error } = await db.from("lead_intake_endpoints").select("id").eq("token", token).eq("active", true).maybeSingle();
  if (error) throw error;
  return (data as { id: string } | null)?.id ?? null;
}

/** Form-encoded inbound-email webhooks: every text field, and each file read as text. */
async function readForm(bytes: ArrayBuffer, contentType: string): Promise<{ result: ParseResult; raw: string }> {
  const form = await new Response(bytes, { headers: { "content-type": contentType } }).formData();
  const fields: Record<string, string> = {};
  const files: InboundAttachment[] = [];
  for (const [key, value] of form.entries()) {
    if (typeof value === "string") fields[key] = value;
    else if (files.length < MAX_FILES && value.size <= MAX_BODY_BYTES) files.push({ filename: value.name, contentType: value.type.toLowerCase(), content: await value.text() });
  }
  const email = emailFromFields(fields, files);
  const raw = JSON.stringify({ fields, files: files.map((f) => ({ filename: f.filename, contentType: f.contentType, content: f.content })) });
  return { result: parseInboundEmail(email), raw };
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (!INTAKE_TOKEN.test(token)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });

  const admin = createServiceRoleClient();
  if (!admin) return NextResponse.json({ error: "not configured" }, { status: 503 });
  let endpointId: string | null;
  try {
    endpointId = await activeEndpoint(admin, token);
  } catch {
    return NextResponse.json({ error: "lookup failed" }, { status: 500 });
  }
  if (!endpointId) return NextResponse.json({ error: "not found" }, { status: 404 });

  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  let parsed: { result: ParseResult; raw: string };
  try {
    // Read whole and measured, whatever content-length claimed (a chunked body has none).
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > MAX_BODY_BYTES) return NextResponse.json({ error: "too large" }, { status: 413 });
    if (contentType.startsWith("multipart/form-data") || contentType.startsWith("application/x-www-form-urlencoded")) {
      parsed = await readForm(bytes, request.headers.get("content-type") ?? "");
    } else {
      const raw = new TextDecoder("utf-8").decode(bytes);
      parsed = { result: parseInboundBody(raw, contentType), raw };
    }
  } catch {
    return NextResponse.json({ error: "unreadable body" }, { status: 400 });
  }

  let outcome: Awaited<ReturnType<typeof recordInbound>>;
  try {
    outcome = await recordInbound(admin, { endpointId, channel: "webhook", result: parsed.result, raw: parsed.raw });
  } catch (err) {
    // Not on file: a 500 makes a retrying source (LeadFlow) send it again.
    console.error("[lead-intake] arrival not logged", endpointId, err instanceof Error ? err.message : err);
    return NextResponse.json({ error: "not saved" }, { status: 500 });
  }

  const toSave = outcome.recorded.filter((r) => r.lead);
  if (toSave.length > 0) {
    after(async () => {
      for (const r of toSave) if (r.lead) await ingestAndReply(admin, r.rowId, r.lead, { endpointId });
    });
  }

  if (!parsed.result.ok) return NextResponse.json({ ok: false, logged: true, error: parsed.result.error });
  return NextResponse.json({ ok: true, format: parsed.result.format, leads: toSave.length, duplicates: outcome.duplicates });
}
