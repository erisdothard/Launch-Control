// Plain-text and HTML lead-notification emails -> NormalizedLead (pure, best effort).
// Dealer website platforms (Dealer Spike, ARI), Discover Boating and the marketplaces send a
// human-readable email by default: "Name: ...", "Phone: ...", or a two-column HTML table. Labels
// vary, so they're matched loosely; anything not understood stays in the raw copy.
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
  type InboundEmail,
  type LeadVehicle,
  type ParseResult,
} from "@/lib/leads/inboundCore";

// Senders whose platform is known from the research (dealer-leads.md). Anything else is named by its domain.
const SENDER_PROVIDERS: Record<string, string> = {
  "endeavorsuite.com": "Dealer Spike",
  "dealerspike.com": "Dealer Spike",
  "leads.boatwizard.com": "Boats Group",
  "boatwizard.com": "Boats Group",
};

type Field =
  | "name" | "first" | "last" | "email" | "phone" | "comments" | "year" | "make" | "model" | "trim" | "stock" | "vin"
  | "condition" | "vehicle" | "price" | "url" | "tradeYear" | "tradeMake" | "tradeModel" | "tradeVehicle" | "tradeMileage"
  | "city" | "region" | "postal" | "timeframe" | "date" | "source";

const LABELS: Record<string, Field> = {};
const label = (field: Field, ...keys: string[]) => keys.forEach((k) => (LABELS[k] = field));
label("name", "name", "fullname", "customername", "customer", "contactname", "yourname", "buyername", "prospectname");
label("first", "firstname", "fname", "givenname");
label("last", "lastname", "lname", "surname", "familyname");
label("email", "email", "emailaddress", "customeremail", "youremail");
label("phone", "phone", "phonenumber", "cellphone", "cell", "mobile", "mobilephone", "mobilenumber", "homephone", "dayphone", "daytimephone", "telephone", "tel", "workphone", "eveningphone", "bestphone", "customerphone");
label("comments", "comments", "comment", "message", "questions", "question", "additionalcomments", "inquiry", "notes", "customercomments", "request", "yourmessage", "additionalinformation");
label("year", "year", "unityear", "vehicleyear", "modelyear", "boatyear");
label("make", "make", "manufacturer", "brand", "unitmake", "vehiclemake", "boatmake");
label("model", "model", "unitmodel", "vehiclemodel", "boatmodel");
label("trim", "trim");
label("stock", "stock", "stocknumber", "stockno", "stocknum", "unitstock");
label("vin", "vin", "hin", "serial", "serialnumber");
label("condition", "condition", "newused", "neworused", "inventorytype");
label("vehicle", "vehicle", "unit", "interestedin", "vehicleofinterest", "unitofinterest", "product", "item", "boat", "listing", "inventory");
label("price", "price", "listprice", "askingprice", "salesprice");
label("url", "url", "link", "listingurl", "pageurl", "unitlink");
label("tradeYear", "tradeinyear", "tradeyear");
label("tradeMake", "tradeinmake", "trademake");
label("tradeModel", "tradeinmodel", "trademodel");
label("tradeVehicle", "tradein", "trade", "tradeinvehicle", "tradevehicle");
label("tradeMileage", "tradeinmileage", "trademileage", "tradeinhours", "tradehours");
label("city", "city");
label("region", "state", "province", "region");
label("postal", "zip", "zipcode", "postalcode", "postcode");
label("timeframe", "timeframe", "purchasetimeframe", "whenplanningtobuy", "planningtopurchase");
label("date", "date", "submitted", "datesubmitted", "submittedon", "requestdate", "received");
label("source", "source", "leadsource", "form", "formname", "leadtype", "website");

/** HTML to text that keeps table rows as "Label: value" lines. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, ": ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6]|table)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&amp;/gi, "&");
}

const keyOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** "Label: value" pairs, in order; a label on its own line takes the next line as its value. */
export function labelledFields(text: string): Map<Field, string> {
  const out = new Map<Field, string>();
  const lines = text.replace(/\r\n?/g, "\n").split("\n").map((l) => l.trim());
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^\*{0,2}([A-Za-z][A-Za-z0-9 #/()'.-]{0,40}?)\*{0,2}\s*[:\t]\s*(.*)$/);
    if (!m) continue;
    const field = LABELS[keyOf(m[1])];
    if (!field || out.has(field)) continue;
    let value = m[2].trim();
    if (!value && i + 1 < lines.length && lines[i + 1] && !/^[A-Za-z][A-Za-z0-9 #/()'.-]{0,40}:/.test(lines[i + 1])) value = lines[++i];
    if (field === "comments") {
      // Comments can run over several lines: take them until the next known label.
      const more: string[] = [];
      for (let j = i + 1; j < lines.length && more.length < 15; j++) {
        const next = lines[j].match(/^([A-Za-z][A-Za-z0-9 #/()'.-]{0,40}?)\s*:/);
        if (next && LABELS[keyOf(next[1])]) break;
        more.push(lines[j]);
      }
      value = [value, ...more].join("\n");
    }
    if (value) out.set(field, value);
  }
  return out;
}

/** "2026 Polaris RZR XP 1000" -> year, make, model. */
function splitVehicle(text: string): Pick<LeadVehicle, "year" | "make" | "model"> {
  const m = clean(text, 200).match(/^((?:19|20)\d{2})\s+(\S+)\s*(.*)$/);
  return m ? { year: m[1], make: m[2], model: m[3] } : { year: "", make: "", model: clean(text, 200) };
}

const EMAIL_ANYWHERE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_ANYWHERE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/;
const AUTOMATED = /(no-?reply|do-?not-?reply|donotreply|mailer-daemon|notifications?@|leads@)/i;

function providerOf(from: string): string {
  const domain = from.split("@")[1]?.toLowerCase() ?? "";
  for (const [d, name] of Object.entries(SENDER_PROVIDERS)) if (domain === d || domain.endsWith(`.${d}`)) return name;
  return domain;
}

/** Best-effort lead from a human-readable notification email. */
export function parseTextLead(email: InboundEmail, raw?: string): ParseResult {
  const body = cleanText(email.text || "", 200_000) || cleanText(htmlToText(email.html || ""), 200_000);
  if (!body) return { ok: false, format: "text", error: "The email has no text to read a lead from." };
  const lead = emptyLead("text", raw ?? body);
  const f = labelledFields(body);
  const own = new Set([email.from.toLowerCase()]);

  lead.firstName = clean(f.get("first"), 120);
  lead.lastName = clean(f.get("last"), 120);
  lead.name = clean(f.get("name"), 200) || [lead.firstName, lead.lastName].filter(Boolean).join(" ");
  lead.email = normalEmail(f.get("email"));
  lead.phone = normalPhone(f.get("phone"));
  if (!lead.email) {
    const replyTo = normalEmail(email.replyTo);
    const guess = replyTo && !own.has(replyTo) && !AUTOMATED.test(replyTo) ? replyTo : (body.match(EMAIL_ANYWHERE) ?? []).map(normalEmail).find((e) => e && !own.has(e) && !AUTOMATED.test(e));
    if (guess) {
      lead.email = guess;
      lead.warnings.push("The email address wasn't labelled; the one in the message was used.");
    }
  }
  if (!lead.phone && !lead.email) {
    const guess = normalPhone(body.match(PHONE_ANYWHERE)?.[0]);
    if (guess) {
      lead.phone = guess;
      lead.warnings.push("The phone number wasn't labelled; the one in the message was used.");
    }
  }
  lead.comments = cleanText(f.get("comments"), MAX_COMMENTS);
  lead.timeframe = clean(f.get("timeframe"), 200);
  lead.address = { street: "", city: clean(f.get("city"), 120), region: clean(f.get("region"), 60), postalCode: clean(f.get("postal"), 20), country: "" };

  const loose = f.get("vehicle") ? splitVehicle(f.get("vehicle") as string) : { year: "", make: "", model: "" };
  const vehicle: LeadVehicle = {
    ...emptyVehicle(),
    year: clean(f.get("year"), 8) || loose.year,
    make: clean(f.get("make"), 80) || loose.make,
    model: clean(f.get("model"), 120) || loose.model,
    trim: clean(f.get("trim"), 120),
    stock: clean(f.get("stock"), 60),
    vin: clean(f.get("vin"), 40),
    condition: clean(f.get("condition"), 20).toLowerCase(),
    price: clean(f.get("price"), 40),
    url: clean(f.get("url"), 500),
  };
  if (hasVehicle(vehicle)) lead.vehicle = vehicle;
  const tradeLoose = f.get("tradeVehicle") ? splitVehicle(f.get("tradeVehicle") as string) : { year: "", make: "", model: "" };
  const trade: LeadVehicle = {
    ...emptyVehicle(),
    year: clean(f.get("tradeYear"), 8) || tradeLoose.year,
    make: clean(f.get("tradeMake"), 80) || tradeLoose.make,
    model: clean(f.get("tradeModel"), 120) || tradeLoose.model,
    interest: "trade-in",
    comments: f.get("tradeMileage") ? `Mileage/hours: ${clean(f.get("tradeMileage"), 40)}` : "",
  };
  if (hasVehicle(trade) && !/^(no|none|n\/a)$/i.test(trade.model)) lead.tradeIn = trade;

  lead.provider = providerOf(email.from) || "email";
  lead.providerDetail = clean(f.get("source"), 120) || clean(email.subject, 120);
  lead.requestDate = isoDate(f.get("date")) ?? isoDate(email.date);

  if (!reachable(lead)) return { ok: false, format: "text", error: "No customer email or phone found in the message." };
  if (!lead.name) lead.warnings.push("No customer name in the message.");
  return { ok: true, format: "text", leads: [lead] };
}
