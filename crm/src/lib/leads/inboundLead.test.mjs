// Inbound dealer leads: ADF XML, Boats Group LeadFlow JSON, plain notification emails (pure functions).
// Run: fnm exec --using=22 node --experimental-strip-types --test src/lib/leads/inboundLead.test.mjs
// All names, addresses and numbers below are fictional.
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";

// The parser modules import "@/lib/..." (the tsconfig alias); map it to src/ for plain node.
const SRC = new URL("../../", import.meta.url).href;
register(
  "data:text/javascript," +
    encodeURIComponent(
      `export async function resolve(s, c, next) {
        if (s.startsWith("@/")) return next(${JSON.stringify(SRC)} + s.slice(2) + ".ts", c);
        return next(s, c);
      }`
    )
);
const m = await import("./inboundLead.ts");
const { parseAdf, parseLeadFlow, parseInboundBody, parseInboundEmail, parseTextLead, leadNote, leadSourceLabel, maskSensitive, phoneDigits, emailFromFields, UNSAFE_XML } = m;

// The sample from harness/research/dealer-leads.md, section 2.
const ADF_SAMPLE = `<?xml version="1.0" encoding="UTF-8"?>
<?adf version="1.0"?>
<adf>
  <prospect status="new">
    <id sequence="1" source="ExampleDealerWebsite">WEB-2026-120801</id>
    <requestdate>2026-12-08T14:32:10-06:00</requestdate>
    <vehicle interest="buy" status="new">
      <id sequence="1" source="ExampleDealerWebsite">INV-55821</id>
      <year>2026</year>
      <make>Polaris</make>
      <model>RZR XP 1000</model>
      <vin>3NSRAE999TE000000</vin>
      <stock>P5521</stock>
      <trim>Ultimate</trim>
      <price type="asking" currency="USD">24999</price>
      <comments>Asked about a winch and roof package</comments>
    </vehicle>
    <vehicle interest="trade-in" status="used">
      <year>2019</year>
      <make>Can-Am</make>
      <model>Maverick X3</model>
      <odometer status="original" units="mi">2140</odometer>
      <comments>Owner says clean title</comments>
    </vehicle>
    <customer>
      <contact>
        <name part="first">Jordan</name>
        <name part="last">Example</name>
        <email preferredcontact="0">jordan@example.com</email>
        <phone type="cellphone" time="evening" preferredcontact="1">615-555-0142</phone>
        <address type="home">
          <street line="1">100 Example Ave</street>
          <city>Nashville</city>
          <regioncode>TN</regioncode>
          <postalcode>37203</postalcode>
          <country>US</country>
        </address>
      </contact>
      <timeframe>
        <description>Within 1 month</description>
      </timeframe>
      <comments>Is this one still in stock? Can I come Saturday?</comments>
    </customer>
    <vendor>
      <id source="ExampleCRM">DEALER-0042</id>
      <vendorname>Example Powersports</vendorname>
      <url>https://www.example-powersports.com</url>
      <contact primarycontact="1">
        <name part="full">Internet Sales</name>
        <email>sales@example-powersports.com</email>
      </contact>
    </vendor>
    <provider>
      <name part="full">Example Website Platform</name>
      <service>Get Best Price form</service>
      <url>https://www.example-powersports.com/inventory/p5521</url>
    </provider>
  </prospect>
</adf>`;

// Shaped after the LeadFlow "Complete Lead" structure (support.boatwizard.com/article/710-leadflow).
const LEADFLOW_SAMPLE = {
  lead: { id: "BG-90001234", date: "2026-12-08T15:04:05Z", source: "Boats Group", detailedSource: "boats.com dealer showroom", detailedSourceSummary: "boats.com", requestType: "Request more info" },
  contact: { name: { display: "Casey Sample", first: "Casey", last: "Sample" }, phone: "(615) 555-0177", email: "Casey.Sample@Example.com", country: "US", postalCode: "37064" },
  customerComments: "Is the trailer included?",
  leadComments: "Customer viewed 3 listings",
  boat: {
    classCode: "Bowrider", condition: "Used", make: "Sea Ray", model: "SPX 190", year: "2021", hin: "SERV0000A121",
    length: { measure: "19", units: "feet" }, location: { city: "Franklin", stateProvince: "TN", country: "US", postalCode: "37064" },
    price: { amount: "38500", currency: "USD" }, stockNumber: "SR-190-7", name: "SPX 190 OB", imtId: "123456", url: "https://www.boats.com/example-listing",
  },
  recipient: { officeName: "Example Marine", officeId: "4242", contactName: "Sales" },
  leadSmart: { leadHistory: [] },
};

test("the research ADF sample becomes one full lead", () => {
  const r = parseAdf(ADF_SAMPLE);
  assert.equal(r.ok, true);
  assert.equal(r.leads.length, 1);
  const l = r.leads[0];
  assert.equal(l.format, "adf");
  assert.equal(l.externalId, "ExampleDealerWebsite:WEB-2026-120801");
  assert.equal(l.resend, false);
  assert.equal(l.name, "Jordan Example");
  assert.equal(l.firstName, "Jordan");
  assert.equal(l.lastName, "Example");
  assert.equal(l.email, "jordan@example.com");
  assert.equal(l.phone, "615-555-0142");
  assert.deepEqual(l.address, { street: "100 Example Ave", city: "Nashville", region: "TN", postalCode: "37203", country: "US" });
  assert.equal(l.comments, "Is this one still in stock? Can I come Saturday?");
  assert.equal(l.timeframe, "Within 1 month");
  assert.equal(l.requestDate, "2026-12-08T20:32:10.000Z");
  assert.deepEqual(
    { year: l.vehicle.year, make: l.vehicle.make, model: l.vehicle.model, trim: l.vehicle.trim, stock: l.vehicle.stock, vin: l.vehicle.vin, condition: l.vehicle.condition, price: l.vehicle.price },
    { year: "2026", make: "Polaris", model: "RZR XP 1000", trim: "Ultimate", stock: "P5521", vin: "3NSRAE999TE000000", condition: "new", price: "24999" },
  );
  assert.equal(l.vehicle.url, "https://www.example-powersports.com/inventory/p5521");
  assert.equal(l.tradeIn.make, "Can-Am");
  assert.equal(l.tradeIn.condition, "used");
  assert.equal(l.tradeIn.comments, "Owner says clean title");
  assert.equal(l.provider, "Example Website Platform");
  assert.equal(l.providerDetail, "Get Best Price form");
  assert.equal(l.vendor, "Example Powersports");
  // The dealer's own contact under <vendor> is never taken for the customer.
  assert.notEqual(l.email, "sales@example-powersports.com");
  assert.ok(l.raw.includes("<adf>"));
  assert.deepEqual(l.warnings, []);
});

test("the spec's own header, upper-case tags, no contact wrapper and two prospects", () => {
  const xml = `<?ADF VERSION "1.0"?>
<?XML VERSION "1.0"?>
<ADF>
  <PROSPECT STATUS="resend">
    <REQUESTDATE>2000-03-30T15:30:20-08:00</REQUESTDATE>
    <VEHICLE><YEAR>1999</YEAR><MAKE>Chevrolet</MAKE><MODEL>Blazer</MODEL></VEHICLE>
    <CUSTOMER>
      <NAME>John Doe</NAME>
      <PHONE TYPE="fax">393-999-3922</PHONE>
      <PHONE>393-999-3921</PHONE>
    </CUSTOMER>
    <VENDOR><VENDORNAME>Example Motors</VENDORNAME></VENDOR>
  </PROSPECT>
  <prospect><customer><contact><name part="full">Ann Other</name><email>ann@example.org</email></contact></customer></prospect>
</ADF>`;
  const r = parseAdf(xml);
  assert.equal(r.ok, true);
  assert.equal(r.leads.length, 2);
  assert.equal(r.leads[0].name, "John Doe");
  assert.equal(r.leads[0].phone, "393-999-3921", "a fax number is never the phone to call");
  assert.equal(r.leads[0].resend, true);
  assert.equal(r.leads[0].vehicle.model, "Blazer");
  assert.equal(r.leads[0].provider, "ADF");
  assert.equal(r.leads[1].email, "ann@example.org");
});

test("ADF wrapped in email text, and HTML-escaped ADF, are both found", () => {
  const wrapped = `New lead from your website.\n\n${ADF_SAMPLE}\n\n--\nSent by the lead system`;
  assert.equal(parseAdf(wrapped).leads[0].email, "jordan@example.com");
  const escaped = `<p>${ADF_SAMPLE.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</p>`;
  assert.equal(parseAdf(escaped).leads[0].phone, "615-555-0142");
});

test("malformed ADF: unclosed and mismatched tags still give the lead", () => {
  const broken = `<?adf version="1.0"?><adf><prospect><requestdate>2026-12-08</requestdate>
    <customer><contact><name part="first">Sam</name><name part="last">Broken</name>
    <email>sam@example.net</email><phone>615 555 0100</phone></customer></contact>
    <vehicle><year>2025</year><make>Yamaha</make><model>Grizzly</model></vehicle>`;
  const r = parseAdf(broken);
  assert.equal(r.ok, true);
  const l = r.leads[0];
  assert.equal(l.email, "sam@example.net");
  assert.equal(l.phone, "615 555 0100");
  assert.equal(l.name, "Sam Broken");
  assert.equal(l.vehicle.make, "Yamaha");
});

test("malformed ADF with no way to reach anyone fails with a reason", () => {
  const r = parseAdf("<adf><prospect><customer><contact><name>Nobody</name></contact></customer></prospect>");
  assert.equal(r.ok, false);
  assert.match(r.error, /no customer email or phone/i);
  assert.equal(parseAdf("<adf><<<>>>").ok, false);
  assert.equal(parseAdf("hello, no xml here").ok, false);
});

test("XXE and entity expansion are refused before parsing", () => {
  const xxe = `<?xml version="1.0"?>
<!DOCTYPE adf [ <!ENTITY xxe SYSTEM "file:///etc/passwd"> ]>
<adf><prospect><customer><contact><name>&xxe;</name><email>x@example.com</email></contact></customer></prospect></adf>`;
  const r = parseAdf(xxe);
  assert.equal(r.ok, false);
  assert.equal(r.error, UNSAFE_XML);
  const laughs = `<!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;&lol;">]><adf><prospect><customer><contact><name>&lol2;</name><email>y@example.com</email></contact></customer></prospect></adf>`;
  assert.equal(parseAdf(laughs).ok, false);
  // Same refusal when it arrives escaped inside an HTML email or through the HTTP body.
  assert.equal(parseInboundBody(xxe, "application/xml").ok, false);
  assert.equal(parseAdf(xxe.replace(/</g, "&lt;").replace(/>/g, "&gt;")).ok, false);
});

test("the standard XML entities still decode", () => {
  const r = parseAdf(`<adf><prospect><customer><contact><name>Pat &amp; Lee</name><email>pat@example.com</email></contact><comments>Under &lt;$20k</comments></customer></prospect></adf>`);
  assert.equal(r.leads[0].name, "Pat & Lee");
  assert.equal(r.leads[0].comments, "Under <$20k");
});

test("a LeadFlow lead becomes one lead with the marketplace as its source", () => {
  const r = parseLeadFlow(JSON.stringify(LEADFLOW_SAMPLE));
  assert.equal(r.ok, true);
  const l = r.leads[0];
  assert.equal(l.format, "leadflow");
  assert.equal(l.externalId, "BG-90001234");
  assert.equal(l.name, "Casey Sample");
  assert.equal(l.email, "casey.sample@example.com");
  assert.equal(l.phone, "(615) 555-0177");
  assert.equal(l.provider, "Boats Group");
  assert.equal(l.providerDetail, "boats.com");
  assert.equal(l.vendor, "Example Marine");
  assert.equal(l.requestDate, "2026-12-08T15:04:05.000Z");
  assert.deepEqual(
    { year: l.vehicle.year, make: l.vehicle.make, model: l.vehicle.model, stock: l.vehicle.stock, vin: l.vehicle.vin, condition: l.vehicle.condition, price: l.vehicle.price, url: l.vehicle.url },
    { year: "2021", make: "Sea Ray", model: "SPX 190", stock: "SR-190-7", vin: "SERV0000A121", condition: "used", price: "38500", url: "https://www.boats.com/example-listing" },
  );
  assert.match(l.comments, /Is the trailer included\?\n---\nCustomer viewed 3 listings/);
  assert.equal(leadSourceLabel(l), "Dealer lead: Boats Group (boats.com)");
});

test("LeadFlow with the published sample's defects (curly quote, trailing comma, missing comma) still reads", () => {
  const sloppy = `{
  "lead": { "id": "BG-1", "source": "Boats Group" },
  "contact": { "email": "a@example.com", "country": "US”" ,
    "phone": "6155550111"
    "postalCode": "37203" },
  "boat": { "make": "Bennington", },
}`;
  const r = parseLeadFlow(sloppy);
  assert.equal(r.ok, true);
  assert.equal(r.leads[0].email, "a@example.com");
  assert.equal(r.leads[0].vehicle.make, "Bennington");
});

test("the minimal LeadFlow lead (id, source, make) has nobody to answer and says so", () => {
  const r = parseLeadFlow(JSON.stringify({ lead: { id: "BG-2", source: "Boats Group" }, boat: { make: "Bennington" } }));
  assert.equal(r.ok, false);
  assert.match(r.error, /no customer email or phone/i);
});

test("parseInboundBody routes by content type and by shape", () => {
  assert.equal(parseInboundBody(ADF_SAMPLE, "application/xml").leads[0].format, "adf");
  assert.equal(parseInboundBody(ADF_SAMPLE, "text/plain").leads[0].format, "adf");
  assert.equal(parseInboundBody(JSON.stringify(LEADFLOW_SAMPLE), "application/json").leads[0].format, "leadflow");
  assert.equal(parseInboundBody("", "application/json").ok, false);
  assert.equal(parseInboundBody("{not json", "application/json").ok, false);
  assert.match(parseInboundBody(JSON.stringify({ hello: "world" }), "application/json").error, /neither/);
});

test("a Postmark inbound webhook with the ADF as a base64 .xml attachment", () => {
  const body = {
    From: "no-reply@endeavorsuite.com",
    Subject: "New lead",
    TextBody: "A lead is attached.",
    HtmlBody: "",
    Date: "Tue, 08 Dec 2026 14:33:00 -0600",
    Attachments: [{ Name: "lead.xml", ContentType: "application/xml", Content: Buffer.from(ADF_SAMPLE).toString("base64") }],
  };
  const r = parseInboundBody(JSON.stringify(body), "application/json");
  assert.equal(r.ok, true);
  assert.equal(r.leads[0].email, "jordan@example.com");
});

test("a LeadFlow email: empty body, lead_attachment.json", () => {
  const email = { from: "leads@leads.boatwizard.com", replyTo: "", subject: "LeadFlow", date: "", text: "", html: "", attachments: [{ filename: "lead_attachment.json", contentType: "application/octet-stream", content: JSON.stringify(LEADFLOW_SAMPLE) }] };
  const r = parseInboundEmail(email, { structuredOnly: true });
  assert.equal(r.ok, true);
  assert.equal(r.leads[0].format, "leadflow");
});

test("a raw multipart MIME message with an application/xml part", () => {
  const mime = [
    "From: Lead System <no-reply@example-platform.com>",
    "Subject: ADF lead",
    "Date: Tue, 08 Dec 2026 14:33:00 -0600",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="b1"',
    "",
    "--b1",
    "Content-Type: text/plain",
    "",
    "Lead below.",
    "--b1",
    "Content-Type: application/xml",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(ADF_SAMPLE).toString("base64").replace(/(.{76})/g, "$1\r\n"),
    "--b1--",
    "",
  ].join("\r\n");
  const r = parseInboundBody(mime, "message/rfc822");
  assert.equal(r.ok, true);
  assert.equal(r.leads[0].name, "Jordan Example");
});

test("SendGrid-style form fields with an .adf file", () => {
  const email = emailFromFields({ from: "Web <no-reply@example-platform.com>", subject: "Lead", text: "see attached" }, [{ filename: "lead.adf", contentType: "text/plain", content: ADF_SAMPLE }]);
  const r = parseInboundEmail(email);
  assert.equal(r.leads[0].format, "adf");
});

test("a synced mailbox only takes structured leads: ordinary mail is not a lead", () => {
  const email = { from: "friend@example.com", replyTo: "", subject: "Lunch?", date: "", text: "Name: Pat\nPhone: 615-555-0199\nLunch Friday?", html: "", attachments: [] };
  assert.equal(parseInboundEmail(email, { structuredOnly: true }).ok, false);
  assert.equal(parseInboundEmail(email).ok, true);
});

test("a plain-text notification email (Dealer Spike style)", () => {
  const email = {
    from: "no-reply@endeavorsuite.com",
    replyTo: "",
    subject: "Get Best Price - 2026 Polaris RZR XP 1000",
    date: "Tue, 08 Dec 2026 14:33:00 -0600",
    text: `You have a new lead!

First Name: Riley
Last Name: Sample
Email: riley@example.com
Phone: (615) 555-0123
Stock #: P5521
Year: 2026
Make: Polaris
Model: RZR XP 1000
Comments: Do you deliver?
Thinking about financing too.
Trade-In: 2018 Honda Pioneer 1000

Example Powersports | 615-555-0000 | sales@example-powersports.com`,
    html: "",
    attachments: [],
  };
  const r = parseTextLead(email);
  assert.equal(r.ok, true);
  const l = r.leads[0];
  assert.equal(l.name, "Riley Sample");
  assert.equal(l.email, "riley@example.com");
  assert.equal(l.phone, "(615) 555-0123");
  assert.equal(l.vehicle.stock, "P5521");
  assert.equal(l.vehicle.make, "Polaris");
  assert.equal(l.comments, "Do you deliver?\nThinking about financing too.");
  assert.deepEqual([l.tradeIn.year, l.tradeIn.make, l.tradeIn.model], ["2018", "Honda", "Pioneer 1000"]);
  assert.equal(l.provider, "Dealer Spike");
  assert.equal(l.requestDate, "2026-12-08T20:33:00.000Z");
});

test("an HTML table notification email", () => {
  const html = `<html><body><table>
    <tr><td><b>Name</b></td><td>Morgan Sample</td></tr>
    <tr><td>E-mail</td><td><a href="mailto:morgan@example.com">morgan@example.com</a></td></tr>
    <tr><td>Interested In</td><td>2024 Grand Design Imagine 2600RB</td></tr>
    <tr><td>Message</td><td>Is it still available?</td></tr>
  </table></body></html>`;
  const r = parseInboundBody(html, "text/html");
  assert.equal(r.ok, true);
  const l = r.leads[0];
  assert.equal(l.name, "Morgan Sample");
  assert.equal(l.email, "morgan@example.com");
  assert.deepEqual([l.vehicle.year, l.vehicle.make, l.vehicle.model], ["2024", "Grand", "Design Imagine 2600RB"]);
  assert.equal(l.comments, "Is it still available?");
});

test("a text email with nothing to reach anyone by fails", () => {
  const r = parseTextLead({ from: "no-reply@example.com", replyTo: "", subject: "Hi", date: "", text: "Somebody looked at a boat.", html: "", attachments: [] });
  assert.equal(r.ok, false);
});

test("SSNs and birth dates are masked in the raw copy", () => {
  const xml = ADF_SAMPLE.replace("<timeframe>", "<ssn>123-45-6789</ssn><dob>1990-01-01</dob><timeframe>");
  const l = parseAdf(xml).leads[0];
  assert.ok(!l.raw.includes("123-45-6789"));
  assert.ok(!l.raw.includes("1990-01-01"));
  assert.ok(l.raw.includes("615-555-0142"), "phone numbers are not mistaken for SSNs");
  assert.equal(maskSensitive('{"ssn":"111-22-3333","dob":"1980-02-02"}'), '{"ssn":"[masked]","dob":"[masked]"}');
});

test("phone digits compare across formats", () => {
  assert.equal(phoneDigits("+1 (615) 555-0142"), "6155550142");
  assert.equal(phoneDigits("615.555.0142"), "6155550142");
});

test("the CRM note says what they want in plain lines", () => {
  const note = leadNote(parseAdf(ADF_SAMPLE).leads[0], "2026-12-08");
  assert.match(note, /^Dealer lead 2026-12-08 from Example Website Platform \(Get Best Price form\)/);
  assert.match(note, /Asked about: 2026 Polaris RZR XP 1000 Ultimate, new, stock P5521, VIN 3NSRAE999TE000000, price 24999/);
  assert.match(note, /Trade-in: 2019 Can-Am Maverick X3, used/);
  assert.match(note, /Comments: Is this one still in stock\?/);
});
