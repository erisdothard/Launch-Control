// Boats Group LeadFlow JSON (Boat Trader, boats.com, YachtWorld) -> NormalizedLead (pure).
// Format per support.boatwizard.com/article/710-leadflow: lead{id,date,source,detailedSource,
// detailedSourceSummary,requestType}, contact{name{display,first,last},phone,email,country,postalCode},
// customerComments, leadComments, boat{classCode,condition,make,model,year,hin,length,location,price,
// stockNumber,name,imtId,url}, recipient{officeName,officeId,contactName}. Only lead.id, lead.source
// and boat.make are promised; anything else may be missing, and unknown fields must be accepted.
// lead.id is the dedupe key: Boats Group resends until it gets a 2xx.
import { clean, cleanText, emptyLead, emptyVehicle, hasVehicle, isoDate, normalEmail, normalPhone, reachable, type ParseResult } from "@/lib/leads/inboundCore";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

/** Whether parsed JSON is a LeadFlow lead. */
export function isLeadFlow(body: unknown): boolean {
  const o = obj(body);
  const lead = obj(o.lead);
  return Boolean(o.lead && (lead.id !== undefined || lead.source !== undefined) && (o.boat || o.contact));
}

/**
 * JSON.parse that tolerates what Boats Group's own sample gets wrong: curly quotes, a stray "\[",
 * trailing commas and a missing comma between two lines. Returns undefined when it still won't parse.
 */
export function lenientJson(text: string): unknown {
  const s = text.replace(/^﻿/, "").trim();
  try {
    return JSON.parse(s);
  } catch {
    // fall through to the repairs
  }
  const repaired = s
    .replace(/[“”]"/g, '"')
    .replace(/[“”]/g, '"')
    .replace(/\\\[/g, "[")
    .replace(/\\\]/g, "]")
    .replace(/,(\s*[}\]])/g, "$1")
    .replace(/("|\d|true|false|null|[}\]])(\s*\n\s*")/g, "$1,$2");
  try {
    return JSON.parse(repaired);
  } catch {
    return undefined;
  }
}

const money = (v: unknown): string => {
  const p = obj(v);
  const amount = clean(p.amount, 30);
  const currency = clean(p.currency, 8).toUpperCase();
  return amount ? (currency && currency !== "USD" ? `${amount} ${currency}` : amount) : clean(v, 30);
};

export function parseLeadFlowObject(body: unknown, raw: string): ParseResult {
  if (!isLeadFlow(body)) return { ok: false, format: "leadflow", error: "Not a LeadFlow lead (no lead block with a boat or contact)." };
  const o = obj(body);
  const meta = obj(o.lead);
  const contact = obj(o.contact);
  const name = obj(contact.name);
  const boat = obj(o.boat);
  const recipient = obj(o.recipient);

  const lead = emptyLead("leadflow", raw);
  lead.externalId = clean(meta.id, 200) || null;
  lead.requestDate = isoDate(meta.date);
  lead.firstName = clean(name.first, 120);
  lead.lastName = clean(name.last, 120);
  lead.name = clean(name.display, 200) || [lead.firstName, lead.lastName].filter(Boolean).join(" ") || clean(contact.name, 200);
  lead.email = normalEmail(contact.email);
  lead.phone = normalPhone(contact.phone);
  lead.address = { street: "", city: "", region: "", postalCode: clean(contact.postalCode, 20), country: clean(contact.country, 60) };
  // Boats Group: show customerComments and leadComments together, with a separator.
  lead.comments = [cleanText(o.customerComments), cleanText(o.leadComments)].filter(Boolean).join("\n---\n");

  const vehicle = {
    ...emptyVehicle(),
    year: clean(boat.year, 8),
    make: clean(boat.make, 80),
    model: clean(boat.model, 120),
    trim: clean(boat.name, 120),
    stock: clean(boat.stockNumber, 60),
    vin: clean(boat.hin, 40),
    condition: clean(boat.condition, 20).toLowerCase(),
    interest: "buy",
    price: money(boat.price),
    url: clean(boat.url, 500),
  };
  if (hasVehicle(vehicle)) lead.vehicle = vehicle;

  lead.provider = clean(meta.source, 80) || "Boats Group";
  // The FAQ: detailedSourceSummary names the site (boats.com, boattrader.com); detailedSource is finer.
  lead.providerDetail = clean(meta.detailedSourceSummary, 120) || clean(meta.detailedSource, 120);
  const requestType = clean(meta.requestType, 120);
  if (requestType) lead.comments = [lead.comments, `Request type: ${requestType}`].filter(Boolean).join("\n");
  lead.vendor = clean(recipient.officeName, 200);

  if (!reachable(lead)) return { ok: false, format: "leadflow", error: "The LeadFlow lead has no customer email or phone." };
  if (!lead.name) lead.warnings.push("No customer name in the lead.");
  return { ok: true, format: "leadflow", leads: [lead] };
}

export function parseLeadFlow(text: string): ParseResult {
  const body = lenientJson(text);
  if (body === undefined) return { ok: false, format: "leadflow", error: "The LeadFlow JSON could not be read." };
  return parseLeadFlowObject(body, text);
}
