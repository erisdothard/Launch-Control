// Turns whatever a lead source sends into normalized leads (pure; no I/O).
//   parseInboundBody   an HTTP POST body: ADF XML, LeadFlow JSON, an inbound-email webhook (JSON),
//                      a raw MIME message, or plain text/HTML.
//   parseInboundEmail  an email: ADF in an .xml/.adf attachment, an XML part or the body; LeadFlow in
//                      a .json attachment or the body; else (unless structuredOnly) the text fallback.
// The route (app/api/leads/intake/[token]) and the Outlook sweep (lib/leads/intake.ts) both use these.
import { looksLikeAdf, parseAdf } from "@/lib/leads/inboundAdf";
import { emailFromWebhook, isoDate, parseMime, type InboundEmail, type NormalizedLead, type ParseResult } from "@/lib/leads/inboundCore";
import { isLeadFlow, lenientJson, parseLeadFlow, parseLeadFlowObject } from "@/lib/leads/inboundLeadFlow";
import { htmlToText, parseTextLead } from "@/lib/leads/inboundText";

export * from "@/lib/leads/inboundCore";
export { parseAdf, looksLikeAdf, UNSAFE_XML } from "@/lib/leads/inboundAdf";
export { parseLeadFlow, isLeadFlow, lenientJson } from "@/lib/leads/inboundLeadFlow";
export { parseTextLead, htmlToText } from "@/lib/leads/inboundText";

export interface ParseEmailOptions {
  /** Only ADF and LeadFlow count (a synced mailbox: ordinary mail must never become a lead). */
  structuredOnly?: boolean;
}

const isXmlName = (a: { filename: string; contentType: string }) => /\.(xml|adf)$/i.test(a.filename) || /xml/.test(a.contentType);
const isJsonName = (a: { filename: string; contentType: string }) => /\.json$/i.test(a.filename) || /json/.test(a.contentType);

/** Fills what the email knows and the payload didn't: the date it arrived, the sender as provider. */
function withEmailContext(result: ParseResult, email: InboundEmail): ParseResult {
  if (!result.ok) return result;
  const arrived = isoDate(email.date);
  const leads: NormalizedLead[] = result.leads.map((l) => ({
    ...l,
    requestDate: l.requestDate ?? arrived,
    provider: l.provider || email.from.split("@")[1] || "",
  }));
  return { ...result, leads };
}

export function parseInboundEmail(email: InboundEmail, options: ParseEmailOptions = {}): ParseResult {
  const failures: ParseResult[] = [];
  const attempt = (r: ParseResult): ParseResult | null => {
    if (r.ok) return withEmailContext(r, email);
    failures.push(r);
    return null;
  };

  for (const a of email.attachments) {
    if (isXmlName(a) || looksLikeAdf(a.content.slice(0, 4000))) {
      const r = attempt(parseAdf(a.content));
      if (r) return r;
    } else if (isJsonName(a)) {
      const r = attempt(parseLeadFlow(a.content));
      if (r) return r;
    }
  }
  for (const body of [email.text, email.html]) {
    if (body && looksLikeAdf(body)) {
      const r = attempt(parseAdf(body));
      if (r) return r;
    }
  }
  const plain = email.text || htmlToText(email.html);
  if (/^\s*\{/.test(plain) && /"lead"\s*:/.test(plain)) {
    const r = attempt(parseLeadFlow(plain));
    if (r) return r;
  }

  if (options.structuredOnly) {
    return failures[0] ?? { ok: false, format: "unknown", error: "No ADF or LeadFlow lead in this email." };
  }
  const text = parseTextLead(email);
  if (text.ok) return withEmailContext(text, email);
  // A structured payload that failed says more than "no text lead found".
  return failures[0] ?? text;
}

const looksLikeMime = (s: string) => /^(received|from|to|subject|date|mime-version|return-path|delivered-to|message-id|content-type):/im.test(s.slice(0, 2000)) && /\r?\n\r?\n/.test(s);

/** Parses an HTTP body by its content type and, when that's vague, by what it looks like. */
export function parseInboundBody(body: string, contentType: string = ""): ParseResult {
  const type = contentType.toLowerCase();
  const trimmed = body.replace(/^﻿/, "").trim();
  if (!trimmed) return { ok: false, format: "unknown", error: "Empty body." };

  if (type.includes("json") || /^[{[]/.test(trimmed)) {
    const json = lenientJson(trimmed);
    if (json === undefined) return { ok: false, format: "unknown", error: "The JSON could not be read." };
    if (isLeadFlow(json)) return parseLeadFlowObject(json, trimmed);
    const email = emailFromWebhook(json);
    if (email) return parseInboundEmail(email);
    return { ok: false, format: "unknown", error: "JSON that is neither a LeadFlow lead nor an inbound email." };
  }
  if (type.includes("xml") || looksLikeAdf(trimmed.slice(0, 4000)) || trimmed.startsWith("<?xml")) return parseAdf(trimmed);
  if (type.includes("rfc822") || looksLikeMime(trimmed)) return parseInboundEmail(parseMime(trimmed));
  const html = type.includes("html") || /<(html|body|table|div|p|br)\b/i.test(trimmed);
  return parseTextLead({ from: "", replyTo: "", subject: "", date: "", text: html ? "" : trimmed, html: html ? trimmed : "", attachments: [] });
}
