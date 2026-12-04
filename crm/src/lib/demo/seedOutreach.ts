import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { StoreClient } from "@/lib/store/db";
import { AUTOMATED_LEAD_SOURCE } from "@/lib/store/types";
import { emailConfig } from "@/lib/email/config";
import { D, DEMO_USER, H, MIN, ago, must, type World } from "./seedUtil";

// The outreach half of the demo's full day (the last walkthrough step): what the AI found and why,
// a batch of first emails waiting for approval, a campaign that is part-way out, and a reply the
// database turned into a pipeline deal on its own. Motorsport businesses, all invented: the
// addresses and websites are on the reserved .example domain, so none can belong to anyone.
// No prices appear in any email.

/** The Outreach Writer's name on a batch (tools/leadgen/leadgen/outreach_writer.py CREATED_BY). */
const AGENT = "agent:outreach-writer";

interface Qualification {
  size_maturity: string;
  size_fit: "right_size" | "too_small" | "too_big" | "unclear";
  business_model: string;
  offerings: string;
  likely_needs: string;
  decision_maker: { name: string; title: string; is_decision_maker: "yes" | "no" | "unclear"; why: string };
  prior_contact: string;
  resembles_rejection: string;
}

interface Prospect {
  business: string;
  contact: string;
  title: string;
  email: string;
  site: string;
  segment: string;
  city: string;
  state: string;
  score: number;
  fit: number;
  why: string;
  hook: string;
  qualification: Qualification;
  /** The first email the writer drafted for the approval batch. */
  subject: string;
  body: string;
}

const q = (
  sizeMaturity: string,
  model: string,
  offerings: string,
  needs: string,
  dm: Qualification["decision_maker"],
  extra: Partial<Qualification> = {}
): Qualification => ({
  size_maturity: sizeMaturity,
  size_fit: "right_size",
  business_model: model,
  offerings,
  likely_needs: needs,
  decision_maker: dm,
  prior_contact: "",
  resembles_rejection: "",
  ...extra,
});

const BATCH: Prospect[] = [
  {
    business: "Redline Hollow Kart Circuit", contact: "Priya Nair", title: "Owner", email: "priya@redlinehollowkarting.example", site: "redlinehollowkarting.example",
    segment: "Karting tracks", city: "Knoxville", state: "TN", score: 88, fit: 91,
    why: "An owner-run outdoor kart track with league nights and corporate events, taking every booking by phone and a contact form.",
    hook: "League sign-ups and corporate bookings both run through one contact form.",
    qualification: q("One track, about a dozen staff, open since 2018", "Arrive-and-drive sessions, weekly leagues, corporate and birthday events",
      "Kart sessions, league seasons, private events", "Online booking for events and a way to follow up with league racers between seasons",
      { name: "Priya Nair", title: "Owner", is_decision_maker: "yes", why: "listed as owner on the track's About page" }),
    subject: "League night sign-ups at Redline Hollow",
    body: "Hi Priya,\n\nI was looking at the league schedule on your site and noticed sign-ups and corporate bookings both go through the same contact form. That usually means a lot of back and forth before a date is confirmed.\n\nWe set up booking pages and follow-up for tracks so a group can pick a date and pay a deposit without a phone call, and league racers hear from you before each season opens.\n\nWould it be worth a short call to see if it fits how you run things?",
  },
  {
    business: "Copperhead Ridge Racing School", contact: "Dale Whitlock", title: "Chief Instructor and Owner", email: "dale@copperheadridgeracing.example", site: "copperheadridgeracing.example",
    segment: "Racing schools", city: "Birmingham", state: "AL", score: 84, fit: 87,
    why: "A licensing school with a full calendar and a waitlist kept in a spreadsheet; the owner teaches and answers every inquiry himself.",
    hook: "Course dates sell out, and the waitlist is an email to the owner.",
    qualification: q("Small school, four instructors, steady repeat students", "Multi-day licensing courses and private coaching days",
      "Competition licence courses, coaching, car rental for students", "A waitlist that fills cancelled seats on its own and reminders before each course",
      { name: "Dale Whitlock", title: "Chief Instructor and Owner", is_decision_maker: "yes", why: "named as founder and the contact for enrolment" }),
    subject: "The waitlist for your licensing courses",
    body: "Hi Dale,\n\nYour spring licensing courses show as full, with a note to email you for the waitlist. When a seat opens up, someone has to notice and write to the next person in line.\n\nWe build that part for racing schools: the waitlist fills an open seat on its own, and students get what they need before the first day without you sending it.\n\nIf that sounds useful, I can show you how it would look for Copperhead Ridge.",
  },
  {
    business: "Pinecrest Hollow Motorsports Park", contact: "Elena Ruiz", title: "General Manager", email: "elena@pinecresthollowpark.example", site: "pinecresthollowpark.example",
    segment: "Club tracks", city: "Savannah", state: "GA", score: 79, fit: 82,
    why: "A member-owned road course renting track days to clubs; rental requests arrive as PDFs by email and the calendar is updated by hand.",
    hook: "Clubs request rental dates with a PDF form sent by email.",
    qualification: q("One facility, member-owned, around twenty staff in season", "Memberships plus track rental to car clubs and schools",
      "Club memberships, track rental days, garage leases", "A rental request form that lands in one place and shows open dates",
      { name: "Elena Ruiz", title: "General Manager", is_decision_maker: "unclear", why: "runs operations; the board approves larger spending" }),
    subject: "Track rental requests at Pinecrest Hollow",
    body: "Hi Elena,\n\nClubs that want a rental day at Pinecrest Hollow download a PDF and email it in. I'd guess a fair number of those end with someone asking which dates are still open.\n\nWe set up rental requests so a club sees the open dates, sends what you need in one go, and it lands in a single list your team works from.\n\nHappy to walk you through an example if it would help.",
  },
  {
    business: "Tailwind Lap Club", contact: "Owen Castillo", title: "Founder", email: "owen@tailwindlapclub.example", site: "tailwindlapclub.example",
    segment: "Track day organizers", city: "Charlotte", state: "NC", score: 76, fit: 80,
    why: "A track-day organizer running events at three circuits, with registration on a different form for each event and no list of past drivers.",
    hook: "Every event has its own registration form, and past drivers aren't told when the next one opens.",
    qualification: q("Founder plus part-time event crew, in its fourth season", "Paid track-day entries, novice coaching add-ons",
      "Open lapping days, novice groups, coaching", "One driver list across events, so past drivers hear about the next date",
      { name: "Owen Castillo", title: "Founder", is_decision_maker: "yes", why: "founder; his name is on every event page" }),
    subject: "Telling past drivers about your next track day",
    body: "Hi Owen,\n\nEach Tailwind event has its own registration form, which works, but it means a driver who came in the fall has to find the spring dates on their own.\n\nWe keep every driver in one place for track-day organizers, so the people who already ran with you hear about the next date first and can enter in a couple of clicks.\n\nWould a quick look at how that works be useful?",
  },
  {
    business: "Iron Apex Race Prep", contact: "Nora Lindqvist", title: "Owner", email: "nora@ironapexraceprep.example", site: "ironapexraceprep.example",
    segment: "Race prep shops", city: "Greenville", state: "SC", score: 72, fit: 74,
    why: "A race prep shop with arrive-and-drive support at regional events; quotes are requested by phone and the site has no way to ask for one.",
    hook: "Trackside support is the busiest service, and the only way to ask for it is to call the shop.",
    qualification: q("Six-person shop, well reviewed, booked ahead in season", "Prep and setup work billed by the job, trackside support by the weekend",
      "Race prep, alignments and setup, trackside support", "A quote request that doesn't depend on someone answering the shop phone",
      { name: "Nora Lindqvist", title: "Owner", is_decision_maker: "yes", why: "owner, named on the shop's contact page" },
      { resembles_rejection: "Similar in size to a shop you marked too small, but this one runs trackside support at events" }),
    subject: "Quote requests when the shop phone is busy",
    body: "Hi Nora,\n\nTrackside support looks like the service people ask about most at Iron Apex, and right now the way to ask is to call the shop. During a race weekend that phone is probably the last thing anyone can get to.\n\nWe build a quote request that takes the car, the event and the dates, and puts it in one list to answer when you're back at the bench.\n\nIf you'd like, I can send over what that would look like for your shop.",
  },
];

/** The two prospects seed.ts already writes, with the qualifier's reasons added (matched on email). */
const EXISTING: { email: string; fit: number; segment: string; why: string; qualification: Qualification }[] = [
  {
    email: "info@harborpointmarina.com", fit: 78, segment: "Marinas",
    why: "A busy marina with boat-club members and transient slips, still taking reservations by phone.",
    qualification: q("One marina, long established, seasonal staff", "Slip rental, fuel dock, a boat club", "Annual and transient slips, storage, club memberships",
      "Online slip reservations and reminders for renewals", { name: "", title: "Office", is_decision_maker: "unclear", why: "only a general office address was found" }),
  },
  {
    email: "office@ironwoodfab.com", fit: 61, segment: "Fabrication shops",
    why: "A growing fabrication shop that builds roll cages and chassis parts alongside general work; no way to request a quote online.",
    qualification: q("About fifteen people and hiring", "Custom fabrication billed by the job", "Roll cages, chassis parts, general metal fabrication",
      "A quote form that lands in a pipeline", { name: "", title: "Office", is_decision_maker: "unclear", why: "only a general office address was found" },
      { size_fit: "unclear" }),
  },
];

/** People on the campaign that is part-way out. Not leads: a pasted list, as a campaign often is. */
const SEASON_LIST = [
  { first: "Gabe", company: "Switchback Karting Co.", email: "gabe@switchbackkarting.example", sent: true },
  { first: "Imani", company: "Quarter Mile Hollow Dragway", email: "imani@quartermilehollow.example", sent: true },
  { first: "Wes", company: "Apex Hollow Autocross Club", email: "wes@apexhollowautocross.example", sent: true },
  { first: "Carmen", company: "Slipstream Sim Racing Lounge", email: "carmen@slipstreamsimlounge.example", sent: false },
  { first: "Theo", company: "Backstretch Speedway", email: "theo@backstretchspeedway.example", sent: false },
  { first: "Lucia", company: "Greenflag Driver Coaching", email: "lucia@greenflagcoaching.example", sent: false },
];

const REPLIER = { business: "Brewer's Bend Dragway", contact: "Hank Brewer", title: "Owner", email: "hank@brewersbenddragway.example", site: "brewersbenddragway.example",
  segment: "Drag strips", city: "Bowling Green", state: "KY" };

function firstName(full: string): string {
  return full.trim().split(/\s+/)[0] ?? "";
}

/** fit_score, why_lead and qualification came after the generated types; this keeps the cast in one place. */
function untyped(db: StoreClient): SupabaseClient {
  return db as unknown as SupabaseClient;
}

function shortDay(now: Date): string {
  return now.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: emailConfig.teamTimeZone });
}

export async function seedOutreach(db: StoreClient, w: World): Promise<void> {
  const { now } = w;
  const raw = untyped(db);

  // What the AI found, and why ------------------------------------------------------------------------
  const prospects = must(
    await raw.from("leads").insert(
      BATCH.map((p, i) => ({
        business_name: p.business, contact_name: p.contact, contact_title: p.title, email: p.email, phone: "", source: AUTOMATED_LEAD_SOURCE, status: "new", notes: "",
        website: `https://${p.site}`, domain: p.site, segment: p.segment, city: p.city, state: p.state,
        score: p.score, score_reason: p.why, outreach_hook: p.hook, scored_at: ago(now, 6 * H + i * MIN), created_at: ago(now, 6 * H + i * MIN),
        fit_score: p.fit, fit_segment: p.segment, why_lead: p.why, qualification: p.qualification,
      }))
    ).select("id, email"),
    "the prospects the AI found"
  ) as { id: string; email: string }[];
  const leadId = (email: string) => prospects.find((r) => r.email === email)?.id ?? null;
  for (const e of EXISTING) {
    must(await raw.from("leads").update({ fit_score: e.fit, fit_segment: e.segment, why_lead: e.why, qualification: e.qualification }).eq("email", e.email).select("id"), "why the AI picked a prospect");
  }

  // A batch of first emails waiting for approval ---------------------------------------------------------
  const batch = must(
    await db.from("email_campaigns").insert({
      name: `${BATCH.length} new first emails · ready for your approval · ${shortDay(now)}`, account_id: w.accountId,
      subject: "An idea for {{company|your team}}", body_text: "Hi {{first_name|there}},\n\nWe build booking pages and follow-up for motorsport businesses, so nobody who asks is left waiting.\n\nWorth a short call?",
      status: "draft", include_signature: true, created_by: AGENT, created_at: ago(now, 5 * H),
    }).select("id").single(),
    "the batch waiting for approval"
  );
  must(
    await db.from("campaign_recipients").insert(
      BATCH.map((p, i) => ({
        campaign_id: batch.id, lead_id: leadId(p.email), email: p.email, status: "pending", step: 1,
        merge: { first_name: firstName(p.contact), full_name: p.contact, company: p.business, email: p.email, city: p.city, state: p.state, website: `https://${p.site}`, title: p.title },
        subject_override: p.subject, body_override: p.body,
        // One is already approved, so the page shows both states and Training has an approved email to star.
        ...(i === 0 && { approved_at: ago(now, 2 * H), approved_by: DEMO_USER }),
      }))
    ).select("id"),
    "the emails waiting for approval"
  );

  // A campaign that is part-way out (pause it, resume it) ---------------------------------------------------
  const season = must(
    await db.from("email_campaigns").insert({
      name: "Spring season check-in", account_id: w.accountId, status: "sending", include_signature: true, created_by: DEMO_USER,
      subject: "Getting {{company}} ready for the spring season",
      body_text: "Hi {{first_name}},\n\nThe season opens soon, and the weeks before it are when most people decide where they'll race or drive this year.\n\nIf it would help to have bookings and follow-ups running on their own before the first event, I'd be glad to show you how other motorsport businesses set it up.\n\nIs this week or next better for a short call?",
      daily_limit: 25, created_at: ago(now, 1 * D), started_at: ago(now, 3 * H),
    }).select("id").single(),
    "the campaign in progress"
  );
  must(
    await db.from("campaign_recipients").insert(
      SEASON_LIST.map((p, i) => ({
        campaign_id: season.id, lead_id: null, email: p.email, step: 1, merge: { first_name: p.first, company: p.company, email: p.email },
        status: p.sent ? "sent" : "pending", sent_at: p.sent ? ago(now, 3 * H - i * 20 * MIN) : null,
      }))
    ).select("id"),
    "the campaign's people"
  );

  // A reply the database turns into a pipeline deal ----------------------------------------------------------
  const hank = must(
    await raw.from("leads").insert({
      business_name: REPLIER.business, contact_name: REPLIER.contact, contact_title: REPLIER.title, email: REPLIER.email, phone: "(270) 555-0164",
      source: AUTOMATED_LEAD_SOURCE, status: "new", notes: "", website: `https://${REPLIER.site}`, domain: REPLIER.site, segment: REPLIER.segment, city: REPLIER.city, state: REPLIER.state,
      score: 86, score_reason: "A weekly drag strip with test-and-tune nights and a paper sign-up at the gate.", scored_at: ago(now, 4 * D), created_at: ago(now, 4 * D),
      fit_score: 89, fit_segment: REPLIER.segment, why_lead: "An owner-run drag strip with weekly events and racers who come back all season; entries are taken on paper at the gate.",
      qualification: q("One strip, family-run, weekly events in season", "Gate entries, test-and-tune nights, bracket racing series", "Race entries, spectator tickets, season points series",
        "Pre-registration so the gate line moves, and a way to reach racers when weather changes a date",
        { name: REPLIER.contact, title: REPLIER.title, is_decision_maker: "yes", why: "owner, signs the track's announcements" }),
    }).select("id").single(),
    "the lead who replies"
  ) as { id: string };
  const thread = must(
    await db.from("email_messages").insert([
      { lead_id: hank.id, account_id: w.accountId, direction: "out", folder: "sent", status: "sent", provider: "resend", from_address: w.address, from_name: w.name, to_address: REPLIER.email,
        subject: "Pre-registration for test-and-tune nights", sent_by: DEMO_USER, created_at: ago(now, 3 * D),
        body_text: "Hi Hank,\n\nRacers at Brewer's Bend fill in a paper form at the gate on test-and-tune nights. On a busy night that line is the first thing they see.\n\nWe set up pre-registration for strips so racers enter from their phone before they leave the house, and you can reach all of them at once when weather moves a date.\n\nWould it be worth a short call?" },
      { lead_id: hank.id, account_id: w.accountId, direction: "in", folder: "inbox", status: "received", provider: "resend", from_address: REPLIER.email, from_name: REPLIER.contact, to_address: w.address,
        subject: "Re: Pre-registration for test-and-tune nights", created_at: ago(now, 40 * MIN), read_at: null,
        body_text: "Yes, I'm interested. The gate line is a real problem on Friday nights and we lose people who don't want to wait. What do you need from me to get started?" },
    ]).select("id, direction"),
    "the reply"
  );
  const replyId = thread.find((m) => m.direction === "in")?.id;
  if (!replyId) throw new Error("Couldn't write the reply: no row came back");
  // Labelled the way the worker labels a reply: the database function opens the deal and the task itself.
  const labelled = await db.rpc("apply_reply_category", {
    p_message_id: replyId,
    p_category: "interested",
    p_reason: "Said yes and asked what is needed to get started.",
    p_next_step: "Reply to Hank and offer a call",
    p_by: "ai",
  });
  if (labelled.error) throw new Error(`Couldn't label the reply: ${labelled.error.message}`);
  must(await db.from("leads").update({ last_contacted_at: ago(now, 3 * D), last_reply_at: ago(now, 40 * MIN), awaiting: "us" }).eq("id", hank.id).select("id"), "the replying lead's dates");
}
