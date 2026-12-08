// Shared shape and helpers for inbound dealer leads (pure functions, no I/O).
// Every format (ADF XML, Boats Group LeadFlow JSON, plain lead-notification email) is turned into a
// NormalizedLead by its own parser; inboundLead.ts picks the parser. Research behind the formats:
// harness/research/dealer-leads.md (outside this public repo).

export type InboundFormat = "adf" | "leadflow" | "text";

export interface LeadVehicle {
  year: string;
  make: string;
  model: string;
  trim: string;
  stock: string;
  vin: string;
  /** "new" / "used" as the source wrote it, else "". */
  condition: string;
  /** ADF interest: buy, lease, sell, trade-in, test-drive. "" when not given. */
  interest: string;
  price: string;
  comments: string;
  url: string;
}

export interface LeadAddress {
  street: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

export interface NormalizedLead {
  format: InboundFormat;
  /** The source's own id for this lead (ADF prospect id, LeadFlow lead.id): the dedupe key for resends. */
  externalId: string | null;
  /** ADF status="resend": the source says it sent this one before. */
  resend: boolean;
  name: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address: LeadAddress;
  comments: string;
  timeframe: string;
  /** The unit they asked about (first non-trade-in vehicle). */
  vehicle: LeadVehicle | null;
  /** Any further units they asked about. */
  otherVehicles: LeadVehicle[];
  tradeIn: LeadVehicle | null;
  /** Who originated the lead: "Boats Group", an ADF <provider> name, a sender domain. */
  provider: string;
  /** Finer detail: the form, the service, the marketplace site. */
  providerDetail: string;
  /** The dealer the lead was addressed to, when the source says. */
  vendor: string;
  /** ISO 8601 when the source gave a readable date, else null. */
  requestDate: string | null;
  warnings: string[];
  /** The payload this lead was read from, with SSNs and birth dates masked. */
  raw: string;
}

export type ParseResult =
  | { ok: true; format: InboundFormat; leads: NormalizedLead[] }
  | { ok: false; format: InboundFormat | "unknown"; error: string };

/** One attachment of an inbound email, already decoded to text. */
export interface InboundAttachment {
  filename: string;
  contentType: string;
  content: string;
}

/** An inbound email, from whichever provider delivered it (see emailFromWebhook / parseMime). */
export interface InboundEmail {
  from: string;
  replyTo: string;
  subject: string;
  date: string;
  text: string;
  html: string;
  attachments: InboundAttachment[];
}

export const MAX_FIELD = 500;
export const MAX_COMMENTS = 4000;

// Control characters except tab and newline.
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** One line of text: trimmed, whitespace collapsed, control characters dropped, cut to `max`. */
export function clean(value: unknown, max: number = MAX_FIELD): string {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return "";
  return value.replace(CONTROL, "").replace(/\s+/g, " ").trim().slice(0, max);
}

/** Free text that keeps its line breaks (comments). */
export function cleanText(value: unknown, max: number = MAX_COMMENTS): string {
  if (typeof value === "number" && Number.isFinite(value)) value = String(value);
  if (typeof value !== "string") return "";
  return value
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL, "")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i;

/** A usable address, lower-cased, or "". Strips "Name <a@b.com>" and mailto:. */
export function normalEmail(value: unknown): string {
  let s = clean(value, 320).replace(/^mailto:/i, "");
  const angle = s.match(/<([^>]+)>/);
  if (angle) s = angle[1].trim();
  s = s.toLowerCase();
  return EMAIL.test(s) ? s : "";
}

/** Digits of a phone number, US country code dropped: "+1 (615) 555-0142" -> "6155550142". */
export function phoneDigits(value: unknown): string {
  const digits = clean(value, 60).replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/** A phone as the source wrote it (tidied), or "" when it has too few digits to dial. */
export function normalPhone(value: unknown): string {
  const s = clean(value, 40);
  const n = phoneDigits(s).length;
  return n >= 7 && n <= 15 ? s : "";
}

/** ISO 8601 for a readable date, else null. */
export function isoDate(value: unknown): string | null {
  const s = clean(value, 80);
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * Masks what must never sit in the CRM: social security numbers and birth dates. Some
 * special-finance sources put them in ADF; the research says never keep them.
 */
export function maskSensitive(raw: string): string {
  return raw
    .replace(/(<\s*(ssn|socialsecurity(number)?|dob|dateofbirth|birthdate|birthday)\b[^>]*>)[^<]*(<\/)/gi, "$1[masked]$4")
    .replace(/("(ssn|socialSecurity(Number)?|dob|dateOfBirth|birthDate|birthday)"\s*:\s*)"[^"]*"/gi, '$1"[masked]"')
    .replace(/\b\d{3}-\d{2}-\d{4}\b/g, "[masked]");
}

export function emptyVehicle(): LeadVehicle {
  return { year: "", make: "", model: "", trim: "", stock: "", vin: "", condition: "", interest: "", price: "", comments: "", url: "" };
}

export function hasVehicle(v: LeadVehicle): boolean {
  return Boolean(v.year || v.make || v.model || v.stock || v.vin);
}

export function emptyAddress(): LeadAddress {
  return { street: "", city: "", region: "", postalCode: "", country: "" };
}

export function emptyLead(format: InboundFormat, raw: string): NormalizedLead {
  return {
    format,
    externalId: null,
    resend: false,
    name: "",
    firstName: "",
    lastName: "",
    email: "",
    phone: "",
    address: emptyAddress(),
    comments: "",
    timeframe: "",
    vehicle: null,
    otherVehicles: [],
    tradeIn: null,
    provider: "",
    providerDetail: "",
    vendor: "",
    requestDate: null,
    warnings: [],
    raw: maskSensitive(raw),
  };
}

/** A lead somebody can answer: it has an email or a phone. */
export function reachable(lead: Pick<NormalizedLead, "email" | "phone">): boolean {
  return Boolean(lead.email || lead.phone);
}

/** "2026 Polaris RZR XP 1000 Ultimate, new, stock P5521, VIN 3NS..." */
export function vehicleWords(v: LeadVehicle): string {
  const title = [v.year, v.make, v.model, v.trim].filter(Boolean).join(" ");
  const bits = [title, v.condition, v.stock && `stock ${v.stock}`, v.vin && `VIN ${v.vin}`, v.price && `price ${v.price}`].filter(Boolean);
  return bits.join(", ");
}

/** Where the lead came from, for leads.source: "Dealer lead: Boats Group (boats.com)". */
export const DEALER_LEAD_SOURCE_PREFIX = "Dealer lead";

export function leadSourceLabel(lead: Pick<NormalizedLead, "provider" | "providerDetail" | "format">): string {
  const who = lead.provider || (lead.format === "adf" ? "ADF" : lead.format === "leadflow" ? "Boats Group" : "email");
  const detail = lead.providerDetail && lead.providerDetail.toLowerCase() !== who.toLowerCase() ? ` (${lead.providerDetail})` : "";
  return `${DEALER_LEAD_SOURCE_PREFIX}: ${who}${detail}`.slice(0, 120);
}

/** The note written onto the CRM lead: everything the salesperson needs, in plain lines. */
export function leadNote(lead: NormalizedLead, today: string): string {
  const lines = [`${DEALER_LEAD_SOURCE_PREFIX} ${today} from ${leadSourceLabel(lead).slice(DEALER_LEAD_SOURCE_PREFIX.length + 2)}`];
  if (lead.resend) lines.push("The source marked this as a resend.");
  if (lead.vehicle) lines.push(`Asked about: ${vehicleWords(lead.vehicle)}`);
  for (const v of lead.otherVehicles) lines.push(`Also asked about: ${vehicleWords(v)}`);
  if (lead.tradeIn) lines.push(`Trade-in: ${vehicleWords(lead.tradeIn)}`);
  if (lead.vehicle?.comments) lines.push(`About the unit: ${lead.vehicle.comments}`);
  if (lead.tradeIn?.comments) lines.push(`About the trade-in: ${lead.tradeIn.comments}`);
  if (lead.timeframe) lines.push(`Timeframe: ${lead.timeframe}`);
  const place = [lead.address.city, lead.address.region, lead.address.postalCode].filter(Boolean).join(", ");
  if (place) lines.push(`Location: ${place}`);
  if (lead.vehicle?.url) lines.push(`Listing: ${lead.vehicle.url}`);
  if (lead.comments) lines.push(`Comments: ${lead.comments}`);
  return lines.join("\n").slice(0, 6000);
}

/** The parsed lead as stored in inbound_leads.parsed: everything but the raw payload (stored beside it). */
export function parsedForLog(lead: NormalizedLead): Omit<NormalizedLead, "raw"> {
  const { raw: _raw, ...rest } = lead;
  void _raw;
  return rest;
}

function decodeBase64(s: string): string {
  try {
    return Buffer.from(s.replace(/\s+/g, ""), "base64").toString("utf8");
  } catch {
    return "";
  }
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

function attachmentsFrom(list: unknown): InboundAttachment[] {
  if (!Array.isArray(list)) return [];
  const out: InboundAttachment[] = [];
  for (const a of list.slice(0, 20)) {
    if (!a || typeof a !== "object") continue;
    const o = a as Record<string, unknown>;
    const filename = str(o.filename) || str(o.Name) || str(o.name) || str(o.fileName);
    const contentType = (str(o.contentType) || str(o.ContentType) || str(o.content_type) || str(o.type)).toLowerCase();
    let content = str(o.content) || str(o.Content) || str(o.contentBytes) || str(o.data);
    const encoding = (str(o.encoding) || str(o.Encoding)).toLowerCase();
    // Postmark and Graph send attachment bodies as base64; a generic sender says so with `encoding`.
    const base64 = encoding === "base64" || "Content" in o || "contentBytes" in o;
    if (base64) content = decodeBase64(content);
    out.push({ filename, contentType, content });
  }
  return out;
}

function addressOf(v: unknown): string {
  if (typeof v === "string") return v;
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return str(o.Email) || str(o.email) || str(o.address) || str(o.value);
  }
  return "";
}

/**
 * An inbound-email webhook body (JSON) as an InboundEmail, or null when it isn't one. Understands
 * Postmark (From, Subject, TextBody, HtmlBody, Attachments[].Content base64), a generic shape
 * (from, subject, text, html, attachments[{filename, contentType, content, encoding}]), a raw MIME
 * message under `raw` / `email` / `rawEmail`, and any of those wrapped in `data`.
 */
export function emailFromWebhook(body: unknown, depth = 0): InboundEmail | null {
  if (!body || typeof body !== "object" || Array.isArray(body) || depth > 2) return null;
  const o = body as Record<string, unknown>;
  const rawMime = str(o.raw) || str(o.rawEmail) || str(o.email) || str(o.mime);
  if (rawMime && /\r?\n\r?\n/.test(rawMime) && /^[A-Za-z-]+:/m.test(rawMime)) return parseMime(rawMime);
  const text = str(o.text) || str(o.TextBody) || str(o.textBody) || str(o["body-plain"]) || str(o.plain);
  const html = str(o.html) || str(o.HtmlBody) || str(o.htmlBody) || str(o["body-html"]);
  const subject = str(o.subject) || str(o.Subject);
  const from = addressOf(o.from) || addressOf(o.FromFull) || str(o.From) || str(o.sender);
  const attachments = attachmentsFrom(o.attachments ?? o.Attachments);
  if (!text && !html && attachments.length === 0) {
    return o.data && typeof o.data === "object" ? emailFromWebhook(o.data, depth + 1) : null;
  }
  return {
    from: normalEmail(from) || clean(from, 320),
    replyTo: normalEmail(addressOf(o.replyTo) || str(o.ReplyTo) || str(o["reply-to"])),
    subject: clean(subject, 500),
    date: str(o.date) || str(o.Date) || str(o.receivedAt) || str(o.timestamp),
    text,
    html,
    attachments,
  };
}

/** Form fields of a multipart inbound-email webhook (SendGrid Inbound Parse, Mailgun routes). */
export function emailFromFields(fields: Record<string, string>, files: InboundAttachment[]): InboundEmail {
  const rawMime = fields.email || fields["body-mime"];
  if (rawMime && /\r?\n\r?\n/.test(rawMime)) {
    const parsed = parseMime(rawMime);
    return { ...parsed, attachments: [...parsed.attachments, ...files] };
  }
  return {
    from: normalEmail(fields.from || fields.sender) || clean(fields.from || fields.sender, 320),
    replyTo: normalEmail(fields["reply-to"] || fields.reply_to),
    subject: clean(fields.subject, 500),
    date: fields.date || fields.Date || "",
    text: fields.text || fields["body-plain"] || fields["stripped-text"] || "",
    html: fields.html || fields["body-html"] || "",
    attachments: files,
  };
}

// --- A small MIME reader: enough to find the text, the HTML and the attachments of one message. ---

function unfoldHeaders(block: string): Map<string, string> {
  const headers = new Map<string, string>();
  for (const line of block.replace(/\r\n/g, "\n").replace(/\n[ \t]+/g, " ").split("\n")) {
    const i = line.indexOf(":");
    if (i > 0) headers.set(line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim());
  }
  return headers;
}

function headerParam(value: string, name: string): string {
  const m = value.match(new RegExp(`${name}\\*?=(?:"([^"]*)"|([^;\\s]+))`, "i"));
  return (m?.[1] ?? m?.[2] ?? "").trim();
}

function decodeQuotedPrintable(s: string): string {
  const bytes = s.replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
  try {
    return Buffer.from(bytes, "latin1").toString("utf8");
  } catch {
    return bytes;
  }
}

function splitHead(raw: string): { head: string; body: string } {
  const m = raw.match(/\r?\n\r?\n/);
  if (!m || m.index === undefined) return { head: raw, body: "" };
  return { head: raw.slice(0, m.index), body: raw.slice(m.index + m[0].length) };
}

function walkMime(raw: string, out: InboundEmail, depth: number): void {
  const { head, body } = splitHead(raw);
  const headers = unfoldHeaders(head);
  const type = (headers.get("content-type") ?? "text/plain").toLowerCase();
  if (type.startsWith("multipart/") && depth < 5) {
    const boundary = headerParam(headers.get("content-type") ?? "", "boundary");
    if (!boundary) return;
    const parts = body.split(`--${boundary}`).slice(1);
    for (const part of parts) {
      if (part.startsWith("--")) break;
      walkMime(part.replace(/^\r?\n/, ""), out, depth + 1);
    }
    return;
  }
  const encoding = (headers.get("content-transfer-encoding") ?? "").toLowerCase();
  const content = encoding === "base64" ? decodeBase64(body) : encoding === "quoted-printable" ? decodeQuotedPrintable(body) : body;
  const disposition = headers.get("content-disposition") ?? "";
  const filename = headerParam(disposition, "filename") || headerParam(headers.get("content-type") ?? "", "name");
  const mediaType = type.split(";")[0].trim();
  if (!filename && mediaType === "text/plain" && !out.text) out.text = content;
  else if (!filename && mediaType === "text/html" && !out.html) out.html = content;
  else if (out.attachments.length < 20) out.attachments.push({ filename, contentType: mediaType, content });
}

/** A raw RFC 822 message as an InboundEmail. */
export function parseMime(raw: string): InboundEmail {
  const { head } = splitHead(raw);
  const headers = unfoldHeaders(head);
  const out: InboundEmail = {
    from: normalEmail(headers.get("from")) || clean(headers.get("from"), 320),
    replyTo: normalEmail(headers.get("reply-to")),
    subject: clean(headers.get("subject"), 500),
    date: headers.get("date") ?? "",
    text: "",
    html: "",
    attachments: [],
  };
  walkMime(raw, out, 0);
  return out;
}
