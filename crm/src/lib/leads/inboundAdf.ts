// ADF (Auto-lead Data Format) 1.0 XML -> NormalizedLead[] (pure).
// The spec contradicts itself and its DTD doesn't validate (KBB's notes), vendors add "V2" variants
// and custom tags, and the spec's own header `<?ADF VERSION "1.0"?>` isn't well-formed XML. So:
// tag and attribute names are read case-blind, processing instructions are dropped, element order
// doesn't matter, unknown tags are ignored, and XML that won't parse is read field by field.
// A DOCTYPE or ENTITY declaration is refused outright: no external entities, no entity expansion.
import { XMLParser } from "fast-xml-parser";
import {
  MAX_COMMENTS,
  clean,
  cleanText,
  emptyLead,
  emptyVehicle,
  hasVehicle,
  isoDate,
  normalEmail,
  normalPhone,
  reachable,
  type LeadVehicle,
  type NormalizedLead,
  type ParseResult,
} from "@/lib/leads/inboundCore";

type Node = unknown;

export const UNSAFE_XML = "The XML declares a DOCTYPE or entities, which lead sources never need. Refused.";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  transformTagName: (t: string) => t.toLowerCase(),
  transformAttributeName: (a: string) => a.toLowerCase(),
  removeNSPrefix: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  processEntities: true,
  htmlEntities: false,
  maxNestedTags: 40,
});

/** Whether a piece of text carries an ADF lead (raw or HTML-escaped). */
export function looksLikeAdf(text: string): boolean {
  return /<\s*(adf|prospect)[\s>]/i.test(text) || /&lt;\s*(adf|prospect)(\s|&gt;)/i.test(text) || /<\?\s*adf/i.test(text);
}

function unescapeHtml(s: string): string {
  return s.replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, "&");
}

/** The ADF part of a body: header PIs dropped, surrounding email text cut away. Throws on DOCTYPE/ENTITY. */
export function extractAdfXml(text: string): string {
  let s = text.replace(/^﻿/, "");
  if (!/<\s*(adf|prospect)[\s>]/i.test(s) && /&lt;\s*(adf|prospect)/i.test(s)) s = unescapeHtml(s);
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(s)) throw new Error(UNSAFE_XML);
  s = s.replace(/<\?[\s\S]*?\?>/g, "");
  const start = s.search(/<\s*adf[\s>]/i) >= 0 ? s.search(/<\s*adf[\s>]/i) : s.search(/<\s*prospect[\s>]/i);
  if (start < 0) return "";
  s = s.slice(start);
  const lower = s.toLowerCase();
  const endAdf = lower.lastIndexOf("</adf>");
  const endProspect = lower.lastIndexOf("</prospect>");
  if (endAdf >= 0) return s.slice(0, endAdf + 6);
  if (endProspect >= 0) return s.slice(0, endProspect + 11);
  return s;
}

const list = (n: Node): Node[] => (n === undefined || n === null || n === "" ? [] : Array.isArray(n) ? n : [n]);

function txt(n: Node): string {
  if (Array.isArray(n)) return txt(n[0]);
  if (typeof n === "string") return n;
  if (typeof n === "number") return String(n);
  if (n && typeof n === "object") {
    const t = (n as Record<string, unknown>)["#text"];
    return typeof t === "string" || typeof t === "number" ? String(t) : "";
  }
  return "";
}

function attr(n: Node, name: string): string {
  if (Array.isArray(n)) return attr(n[0], name);
  if (!n || typeof n !== "object") return "";
  const v = (n as Record<string, unknown>)[`@_${name}`];
  return typeof v === "string" ? v.trim() : "";
}

function child(n: Node, name: string): Node {
  if (Array.isArray(n)) return child(n[0], name);
  if (!n || typeof n !== "object") return undefined;
  return (n as Record<string, unknown>)[name];
}

function readNames(contact: Node): { full: string; first: string; last: string } {
  const parts: Record<string, string> = {};
  for (const n of list(child(contact, "name"))) {
    const part = (attr(n, "part") || "full").toLowerCase();
    const value = clean(txt(n), 120);
    if (value && !parts[part]) parts[part] = value;
  }
  const first = parts.first ?? "";
  const last = parts.last ?? "";
  const full = parts.full || [first, parts.middle, last, parts.suffix].filter(Boolean).join(" ");
  return { full, first, last };
}

function readPhone(contact: Node): string {
  const phones = list(child(contact, "phone"))
    .map((p) => ({ value: normalPhone(txt(p)), type: attr(p, "type").toLowerCase(), preferred: attr(p, "preferredcontact") === "1" }))
    .filter((p) => p.value && p.type !== "fax" && p.type !== "pager");
  const rank = (p: (typeof phones)[number]) => (p.preferred ? 0 : p.type === "cellphone" ? 1 : p.type === "voice" || p.type === "" ? 2 : 3);
  return phones.sort((a, b) => rank(a) - rank(b))[0]?.value ?? "";
}

function readEmail(contact: Node): string {
  for (const e of list(child(contact, "email"))) {
    const v = normalEmail(txt(e));
    if (v) return v;
  }
  return "";
}

function readVehicle(v: Node): LeadVehicle {
  const price = child(v, "price");
  const currency = attr(price, "currency");
  const priceText = clean(txt(price), 40);
  return {
    ...emptyVehicle(),
    year: clean(txt(child(v, "year")), 8),
    make: clean(txt(child(v, "make")), 80),
    model: clean(txt(child(v, "model")), 120),
    trim: clean(txt(child(v, "trim")), 120),
    stock: clean(txt(child(v, "stock")), 60),
    vin: clean(txt(child(v, "vin")), 40),
    condition: clean(attr(v, "status") || txt(child(v, "condition")), 20).toLowerCase(),
    interest: clean(attr(v, "interest"), 20).toLowerCase(),
    price: priceText && currency && currency.toUpperCase() !== "USD" ? `${priceText} ${currency}` : priceText,
    comments: cleanText(txt(child(v, "comments")), 2000),
    url: clean(txt(child(v, "url")), 500),
  };
}

function readProspect(p: Node, raw: string): NormalizedLead {
  const lead = emptyLead("adf", raw);
  const ids = list(child(p, "id"));
  const id = clean(txt(ids[0]), 200);
  const idSource = clean(attr(ids[0], "source"), 120);
  lead.externalId = id ? (idSource ? `${idSource}:${id}` : id) : null;
  lead.resend = attr(p, "status").toLowerCase() === "resend";
  const requested = clean(txt(child(p, "requestdate")), 80);
  lead.requestDate = isoDate(requested);
  if (requested && !lead.requestDate) lead.warnings.push(`Unreadable request date "${requested}".`);

  const customer = child(p, "customer");
  // Some senders skip the <contact> wrapper and put name/email/phone straight under <customer>.
  const contact = child(customer, "contact") ?? customer ?? child(p, "contact");
  const names = readNames(contact);
  lead.name = names.full;
  lead.firstName = names.first;
  lead.lastName = names.last;
  lead.email = readEmail(contact);
  lead.phone = readPhone(contact);
  const address = child(contact, "address");
  if (address) {
    lead.address = {
      street: list(child(address, "street")).map((s) => clean(txt(s), 200)).filter(Boolean).join(", "),
      city: clean(txt(child(address, "city")), 120),
      region: clean(txt(child(address, "regioncode")) || txt(child(address, "state")), 60),
      postalCode: clean(txt(child(address, "postalcode")), 20),
      country: clean(txt(child(address, "country")), 60),
    };
  }
  lead.comments = cleanText(txt(child(customer, "comments")), MAX_COMMENTS);
  lead.timeframe = clean(txt(child(child(customer, "timeframe"), "description")) || txt(child(customer, "timeframe")), 200);

  for (const v of list(child(p, "vehicle")).map(readVehicle)) {
    if (!hasVehicle(v) && !v.comments) continue;
    if (v.interest === "trade-in" || v.interest === "tradein") {
      if (!lead.tradeIn) lead.tradeIn = v;
    } else if (!lead.vehicle) lead.vehicle = v;
    else lead.otherVehicles.push(v);
  }
  // A vendor variant: <tradein> as its own block.
  const tradeTag = child(p, "tradein") ?? child(p, "trade-in");
  if (!lead.tradeIn && tradeTag) {
    const v = readVehicle(tradeTag);
    if (hasVehicle(v)) lead.tradeIn = { ...v, interest: "trade-in" };
  }

  const vendor = child(p, "vendor");
  lead.vendor = clean(txt(child(vendor, "vendorname")), 200);
  const provider = child(p, "provider");
  const providerName = readNames(provider).full || clean(txt(child(provider, "name")), 200);
  lead.provider = providerName || idSource || "ADF";
  lead.providerDetail = clean(txt(child(provider, "service")), 200);
  if (lead.vehicle && !lead.vehicle.url) lead.vehicle.url = clean(txt(child(provider, "url")), 500);

  if (!lead.name) lead.warnings.push("No customer name in the lead.");
  return lead;
}

const TAG = (name: string) => new RegExp(`<\\s*${name}\\b([^>]*)>([^<]*)<\\s*/\\s*${name}\\s*>`, "gi");

/** Reads the fields one by one from XML too broken to parse. */
function salvage(xml: string, raw: string): NormalizedLead {
  const lead = emptyLead("adf", raw);
  const first = (name: string) => {
    for (const m of xml.matchAll(TAG(name))) {
      const v = m[2].trim();
      if (v) return v;
    }
    return "";
  };
  const names: Record<string, string> = {};
  for (const m of xml.matchAll(TAG("name"))) {
    const part = (m[1].match(/part\s*=\s*["']?(\w+)/i)?.[1] ?? "full").toLowerCase();
    if (!names[part] && m[2].trim()) names[part] = clean(m[2], 120);
  }
  lead.firstName = names.first ?? "";
  lead.lastName = names.last ?? "";
  lead.name = names.full || [names.first, names.last].filter(Boolean).join(" ");
  lead.email = normalEmail(first("email"));
  lead.phone = normalPhone(first("phone"));
  lead.comments = cleanText(first("comments"));
  lead.requestDate = isoDate(first("requestdate"));
  const v = { ...emptyVehicle(), year: clean(first("year"), 8), make: clean(first("make"), 80), model: clean(first("model"), 120), stock: clean(first("stock"), 60), vin: clean(first("vin"), 40) };
  if (hasVehicle(v)) lead.vehicle = v;
  lead.provider = "ADF";
  lead.warnings.push("The XML was malformed, so its fields were read one by one. Check the lead against the raw copy.");
  return lead;
}

/** Parses ADF from a body, an XML part or an attachment's text. */
export function parseAdf(text: string): ParseResult {
  let xml: string;
  try {
    xml = extractAdfXml(text);
  } catch (err) {
    return { ok: false, format: "adf", error: err instanceof Error ? err.message : UNSAFE_XML };
  }
  if (!xml) return { ok: false, format: "adf", error: "No <adf> or <prospect> element found." };

  let prospects: Node[] = [];
  try {
    const doc = parser.parse(xml) as Record<string, unknown>;
    prospects = list(child(doc.adf, "prospect"));
    if (prospects.length === 0) prospects = list(doc.prospect);
  } catch {
    prospects = [];
  }

  let leads = prospects.map((p) => readProspect(p, text));
  if (!leads.some(reachable)) {
    const salvaged = salvage(xml, text);
    leads = reachable(salvaged) ? [salvaged] : [];
  }
  const usable = leads.filter(reachable);
  if (usable.length === 0) return { ok: false, format: "adf", error: "The ADF lead has no customer email or phone." };
  if (usable.length < leads.length) usable[0].warnings.push(`${leads.length - usable.length} prospect(s) in this ADF had no email or phone and were skipped.`);
  return { ok: true, format: "adf", leads: usable };
}
