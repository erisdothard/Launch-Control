"""Steps 2 and 3 of the method: set a design direction for this company, then build the concept site's
content and the one-page proposal. Later rounds revise the same content from the reviewer's notes.

Claude writes content and picks the look, never markup. The concept is the company's own site: its
colours, a light or dark ground, a type family and a corner shape chosen for that company, rendered by
crm/src/components/concept. Nothing of Launch Control's brand shows on it. Images are referred to by
the capture ids (img-3) and resolved here, links are kept only when they appear in a source, and
the result is validated against content.py (the same limits as the CRM's zod schema).
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from typing import Any, Protocol

import anthropic
from pydantic import ValidationError

from leadgen.copy_rules import time_word_hits
from leadgen.proposal import media
from leadgen.proposal.capture import Capture
from leadgen.proposal.content import ProposalContent, SiteContent, dump, is_http_url

log = logging.getLogger(__name__)

MODEL = "claude-sonnet-5-5"
TIMEOUT_S = 600.0
IMG_ID = re.compile(r"^img-\d{1,3}$")


class Asker(Protocol):
    def ask(self, system: str, content: list[dict[str, Any]], max_tokens: int) -> str: ...


SUBMIT_TOOL: dict[str, Any] = {
    "name": "submit",
    "description": "Submit the result: the JSON object the instructions describe, as this tool's input.",
    "input_schema": {"type": "object", "additionalProperties": True},
}


SUBMIT_RULE = "\n\nAnswer only by calling the submit tool once, with the whole JSON object as its input. Write no other text."


class ClaudeAsker:
    def __init__(self, client: anthropic.Anthropic | None = None, model: str = MODEL) -> None:
        self.client = client or anthropic.Anthropic(max_retries=2, timeout=TIMEOUT_S)
        self.model = model

    def ask(self, system: str, content: list[dict[str, Any]], max_tokens: int) -> str:
        """The reply as JSON text. Claude answers through a forced `submit` tool call, so the JSON is
        well formed (forced tool_choice is a 400 on this model, so the prompt names the tool; free text drifted into unescaped quotes on long content)."""
        # Streamed so a long build (thinking plus a large JSON) can use a big token ceiling without the
        # SDK's non-streaming timeout guard.
        with self.client.messages.stream(
            model=self.model, max_tokens=max(max_tokens, 32000), system=system + SUBMIT_RULE,
            messages=[{"role": "user", "content": content}], tools=[SUBMIT_TOOL], tool_choice={"type": "auto"},
        ) as stream:
            msg = stream.get_final_message()
        if msg.stop_reason == "max_tokens":
            raise ValueError("the reply was cut off before it finished")
        if msg.stop_reason == "refusal":
            raise ValueError("the model declined this request")
        for block in msg.content:
            if getattr(block, "type", "") == "tool_use":
                data = block.input
                # Unwrap {"json": {...}} or {"result": "<json text>"} style wrappers.
                if isinstance(data, dict) and len(data) == 1:
                    inner = next(iter(data.values()))
                    if isinstance(inner, dict):
                        data = inner
                    elif isinstance(inner, str) and inner.lstrip().startswith("{"):
                        return inner
                return json.dumps(data)
        return "".join(getattr(b, "text", "") for b in msg.content if getattr(b, "type", "") == "text")


def parse_json(text: str) -> dict[str, Any]:
    """The first JSON object in a reply (fenced or bare). Raises ValueError when there is none."""
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.S)
    raw = fenced.group(1) if fenced else text[text.find("{") : text.rfind("}") + 1]
    if not raw:
        raise ValueError("no JSON object in the reply")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError("the reply is not a JSON object")
    return data


# --- The rules every step writes under --------------------------------------------------------------

VOICE = """Voice: plain, confident, mechanical. Short sentences, verbs first. No buzzwords, no hype, no
exclamation marks, no em-dashes (use a comma, a colon or a full stop). Sentence case headlines."""

NO_TIME = """Never make a time or speed claim in anything you write: no "fast", "quick", "instantly",
"minutes", "hours", "days", "today", "tomorrow", "daily", "weekly", "24/7", "same day", "right away",
"saves time", "respond within". "Instant reply"
is the name of a feature and may be used as a name only. Facts from the client's own sources (a
12-hour race, a race date) are facts, not claims, and stay as given."""

NO_FABRICATION = """Never invent a fact. Every name, number, price, result, date, place, email, phone
and service must come from the brief or the captured pages. If a source says a fact needs the client's
approval, or you are inferring it, set "confirm": true on that item and add a plain line to
"toConfirm". If a source says not to present something yet, leave it out. Credit results to whoever
earned them, exactly as the source words it. Prices appear only if they are the client's own prices
from a source, in the item's "meta" line, and they carry "confirm": true unless the source says they
are final."""


# --- Step 2: direction ------------------------------------------------------------------------------

DIRECTION_SYSTEM = f"""You are a senior web designer. You are setting the design direction for a new website for
one company. The site is THEIR site and must look like it belongs to them and to their trade. It carries
no other firm's branding and must not look like a template or like an agency's house style.

The first screen commits to ONE large real thing taken from this business: its best photograph, or its
own mark at sign size when no photograph is good enough. Never a bare headline on a flat colour.

How to choose the look:
- If they have a website today (you are shown it), keep what makes it theirs: its colours, whether its
  ground is light or dark, and the character of its type. The new site is the same brand, made clearer
  and better built, not a different brand.
- If they have no website, design from their own materials: the logo, the liveries or products in their
  photos, their social pages, and what buyers in their trade expect.
- ground: "light" or "dark". Follow their current site when it has one. Otherwise pick what their logo
  and photos sit best on (a logo drawn for a black ground wants "dark"; most trades and makers read
  best on "light").
- type: "condensed" (bold condensed sans: racing, trucks, trailers, heavy equipment, powersports),
  "slab" (slab serif: workshops, heritage trades, restoration, farm and construction),
  "serif" (premium, heritage, classic and collector brands), "modern" (clean sans: everything else).
- headings: "upper" when the trade's signage runs in capitals and the type is "condensed"; else "normal".
- shape: "square" (hard, engineered, industrial), "soft" (most companies), "round" (friendly, consumer).
- hero: "photo" when there is a sharp landscape photograph that can fill the screen with room for type
  on its left; "split" when the best photo is good but small, portrait or busy (it sits framed beside
  the type); "type" when no photograph qualifies (their own mark stands at sign size beside the headline).

Rules:
- Pick only images that clearly belong to THIS company (their cars, shop, people, logo, events). Reject
  other brands' logos, series or sanctioning-body graphics, sponsor banners, stock-looking or blurry
  images, screenshots of text, and anything you are unsure about.
- The hero image must be a sharp landscape photograph (never a drawing, illustration or graphic) with
  room for type on its left; null if none qualifies.
- The logo must be the company's own mark; null if none qualifies.
- Colours: the primary is the company's main brand colour (from its logo, livery or site), as #rrggbb.
  Secondary and tertiary are its next colours, or null. Never pick a grey, black or white as primary
  unless the brand truly has no colour; then pick the strongest colour in its photos. The primary
  fills the buttons and the inquiry panel, so on a dark ground a bright brand colour leads (yellow
  before navy) and on a light ground a strong or deep one leads (navy before pale yellow). Read the
  colours off the company's own logo, livery and site; colours from a host site's chrome (a series or
  club page) are not theirs.
- A photo of their car or their people beats a logo for the hero. A wide photographic banner (about 3:1)
  works as the hero when it shows their car.
{VOICE}

Reply with ONLY a JSON object:
{{"summary": "2-3 sentences: the mood and why these choices fit this company", "logo": "img-N"|null,
"hero_image": "img-N"|null, "story_image": "img-N"|null, "gallery": ["img-N", ...] (0-6: photos, or clean
drawings of their own cars and liveries, which show an offer well; never a logo),
"colors": {{"primary": "#rrggbb", "secondary": "#rrggbb"|null, "tertiary": "#rrggbb"|null}},
"design": {{"ground": "light"|"dark", "type": "modern"|"condensed"|"slab"|"serif", "shape": "square"|"soft"|"round",
"hero": "photo"|"split"|"type", "headings": "normal"|"upper"}},
"sections": ["offers"|"story"|"schedule"|"media", ...] (the order that sells this company best, 2-5),
"notes": "what the builder must get right for this company"}}"""


def sources_text(cap: Capture, brief: str, limit: int = 30000) -> str:
    parts = []
    if brief:
        parts.append(f"## Brief from our business development lead (Max)\n{brief.strip()}")
    for s in cap.sources:
        if not s.ok:
            parts.append(f"## {s.url} ({s.kind}): could not be read ({s.error})")
            continue
        parts.append(f"## {s.url} ({s.kind})\nTitle: {s.title}\nDescription: {s.description}\n{s.text}")
    if cap.current is None:
        parts.append("## Their website\nThey have no website of their own (none was given).")
    return "\n\n".join(parts)[:limit]


def image_blocks(cap: Capture) -> list[dict[str, Any]]:
    blocks: list[dict[str, Any]] = []
    for c in cap.images:
        b64 = media.thumbnail_b64(c.raw)
        if not b64:
            continue
        blocks.append({"type": "text", "text": f"{c.id} ({c.kind}, {c.stored['width']}x{c.stored['height']}) from {c.page}. Alt: {c.alt or '-'}"})
        blocks.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": b64}})
    return blocks


DESIGN_CHOICES: dict[str, tuple[str, ...]] = {
    "ground": ("light", "dark"),
    "type": ("modern", "condensed", "slab", "serif"),
    "shape": ("soft", "square", "round"),
    "hero": ("photo", "split", "type"),
    "headings": ("normal", "upper"),
}


def clean_design(raw: Any) -> dict[str, str]:
    """The design choices, each one a known value (the first of its choices when missing or unknown)."""
    given = raw if isinstance(raw, dict) else {}
    return {key: given.get(key) if given.get(key) in choices else choices[0] for key, choices in DESIGN_CHOICES.items()}


def current_site_blocks(cap: Capture) -> list[dict[str, Any]]:
    """Their site as it stands, so the direction keeps their identity instead of inventing one."""
    blocks: list[dict[str, Any]] = []
    for i, tile in enumerate(cap.current_tiles[:2], 1):
        blocks.append({"type": "text", "text": f"THEIR CURRENT WEBSITE, desktop, piece {i} from the top"})
        blocks.append({"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": media.jpeg_b64(tile)}})
    return blocks


def direction(asker: Asker, cap: Capture, brief: str, name: str) -> dict[str, Any]:
    content: list[dict[str, Any]] = [
        {"type": "text", "text": f"Company: {name}\n\nColour candidates found: {', '.join(cap.palette) or 'none'}\n\n{sources_text(cap, brief, 12000)}"},
        *current_site_blocks(cap),
        *image_blocks(cap),
        {"type": "text", "text": "Set the direction now. JSON only."},
    ]
    data = parse_json(asker.ask(DIRECTION_SYSTEM, content, 8000))
    ids = {c.id for c in cap.images}
    for key in ("logo", "hero_image", "story_image"):
        if data.get(key) not in ids:
            data[key] = None
    data["gallery"] = [g for g in data.get("gallery") or [] if g in ids][:6]
    colors = data.get("colors") if isinstance(data.get("colors"), dict) else {}
    hexes = [colors.get(k) if isinstance(colors.get(k), str) and re.fullmatch(r"#[0-9a-fA-F]{6}", colors.get(k) or "") else None
             for k in ("primary", "secondary", "tertiary")]
    data["colors"] = {"primary": hexes[0] or (cap.palette[0] if cap.palette else "#1f4e79"), "secondary": hexes[1], "tertiary": hexes[2]}
    data["design"] = clean_design(data.get("design"))
    if data["hero_image"] is None:
        data["design"]["hero"] = "type"
    return data


# --- Step 3: build ----------------------------------------------------------------------------------

SHAPE = """Output shape (JSON). Strings have hard length limits; stay well under them.
{
 "site": {
  "version": 1,
  "brand": {"name": str<=80, "logo": "img-N"|null, "colors": {"primary": "#rrggbb", "secondary": "#rrggbb"|null, "tertiary": "#rrggbb"|null}, "location": str<=120},
  "direction": {"summary": str<=600},
  "hero": {"eyebrow": [str<=40] (0-3), "title": str<=90 (aim for <=60), "body": str<=360, "image": "img-N"|null,
           "primaryCta": {"label": str<=40, "path": inquiry path id|null}, "secondaryCta": {"label": str<=40, "section": section id}|null},
  "sections": [ 2-5 of these, ids are lowercase-slugs, unique:
    {"kind": "offers", "id", "title": str<=80, "intro": str<=500, "items": [ 1-6 {"title": str<=80, "body": str<=500, "points": [str<=200] (0-8), "meta": str<=80, "confirm": bool, "cta": {"label", "path"}|null, "image": "img-N"|null} ]},
    {"kind": "story", "id", "title", "body": str<=1400 (paragraphs split by a blank line), "highlights": [ {"text": str<=200, "confirm": bool} ] (0-10), "image": "img-N"|null},
    {"kind": "schedule", "id", "title", "intro", "groups": [ 1-4 {"label": str<=60, "note": str<=300, "events": [ 1-24 {"date": str<=40, "venue": str<=100, "place": str<=80, "note": str<=120, "confirm": bool} ]} ], "footnote": str<=500},
    {"kind": "media", "id", "title", "intro", "images": ["img-N"] (0-6), "links": [ {"label": str<=80, "href": a source link, "kind": "video"|"social"|"article"} ] (0-8)}
  ],
  "inquiry": {"title": str<=80, "body": str<=400,
     "paths": [ 1-4 {"id": slug, "label": str<=40, "intro": str<=240, "fields": [ 0-7 {"id": slug, "label": str<=60, "kind": "text"|"email"|"tel"|"select"|"textarea", "options": [str<=60] (select only, <=10), "required": bool} ]} ],
     "reply": {"subject": str<=120, "body": str<=1200}, "booking": {"title": str<=80, "body": str<=300, "visitTypes": [str<=40] (1-4)}},
  "contact": {"email": str, "phone": str, "links": [ {"label": str<=40, "href": a source link} ] (0-6)},
  "toConfirm": [str<=240] (0-20)
 },
 "proposal": {
  "version": 1, "headline": str<=120, "intro": str<=700,
  "sections": [ exactly these four, in this order:
    {"id": "today", "title", "body": str<=900, "points": [str<=220] (0-8)},
    {"id": "site", ...}, {"id": "crm", ...}, {"id": "next", ...} ]
 }
}"""

BUILD_SYSTEM = f"""You are Launch Control's builder. Launch Control is a business development firm: it builds the
commercial engine behind a company (website, CRM, inquiries, follow-up) and runs it with them. You are
writing the content for (1) a concept website for one company and (2) a one-page proposal to that company.
The concept website is the company's own site: it speaks as them and never names Launch Control. Only the
proposal is from Launch Control. You write content only, in the shape below.

The concept website:
- Its job: make the company's real offers easy to understand and make inquiring easy. Lead with what a
  visitor can buy or do, then the proof (story, results), then schedule and media.
- Hero: one clear headline about what they offer, one lead sentence, a primary button that opens the
  inquiry on the most important path, a secondary button to a section.
- One inquiry path per offer, each with its own fields (the form always asks name and email itself; do
  not add those). The reply is the instant reply every inquiry gets: thanks them by {{name}}, restates what
  they asked about ({{path}}), says what happens next, and points to picking a time with the booking link.
  It never promises a response time. Sign it with the company's name, or the owner's first name if a
  source gives it.
- Booking: what the visitor books (a call, a shop visit, a seat fitting...) from the sources' world.
- Use the direction's images and colours. Use the exact image ids; never write an image URL. The hero
  image is a photo or null, never the logo. Every photo you place has a reason to be where it is (a
  portrait goes with the story, not alone in the media list). Offer images go on every offer or on
  none: give each offer the image that shows it (the car you drive in an arrive-and-drive offer, the car
  you race for a seat) only when every offer has one. The hero is a photograph, never a drawing. No
  image appears twice on the page.
- Links (media, contact) only from the sources list you are given. Media links are about the company
  itself (its own channels, films and press about it); a page about another organisation is a source,
  not media.
- Edit hard. A story is four to six highlights, never a full career list, and no row reads like a
  citation ("per the 2008 report"). If a whole group of facts needs confirming, mark the group once
  (in toConfirm) rather than every row. An offer has at most three points; every point is a real fact.
- The site speaks as the company, in plain statements. Never cite where a fact came from ("its
  materials say", "his profile lists", "per the report") and never write defensive asides ("not to
  us", "belongs to X, not Y"): state the fact correctly and positively ("raced the ex-TRG GTO.R")
  and let a To confirm mark carry any doubt. No pointers to other sections ("see the media below").
- No placeholder notes on the site ("contact details to come", "photos to follow", "coming soon"):
  what is missing goes in toConfirm only, and the section simply does without it.
- Button labels fit on one line on a phone: four words or fewer ("Ask about a seat").
- Write prices the client gave as plain words a buyer reads ("From $N per person per event"), never
  as shorthand.
- A date said twice says the same thing: a note or footnote never gives a date that differs from its
  event row.
- Say each thing once: the location appears in the hero eyebrow or the contact block, not both and not
  repeated in the lead.

The proposal (from Launch Control to the company):
- Written to the company in the second person ("you", "your") from start to finish; never switch to
  "they" or their name in the third person.
- headline: about them and what they get, not about us. intro: two or three sentences.
- today: what is weak today, specific and fair (no site of their own, inquiries scattered across social
  messages and profiles on other organisations' sites, nothing to capture an inquiry...). Only what the
  capture shows or the brief says.
- site: what the concept does for them, tied to their offers: what a visitor sees and can do. The
  proposal is read by the client, so never mention our own working rules (no "invented prices", no
  "clear wording that", no notes about sourcing); say what the page gives their buyers.
- crm: the Launch Control CRM set up their way: every inquiry from the site lands as a lead with its
  path's answers, the instant reply goes out in their words, the booking link, follow-up when a lead goes
  quiet, two-way texting. The page already lists those four features, so the points never restate
  them: each point is a setup specific to one of their inquiry paths (what that lead carries, who it
  goes to, what the reply asks for).
- site: at most three points, each about what a buyer can do on the page, not a list of its sections.
- next: review the concept together, confirm the items marked To confirm, then we build and run it.
  At most five items to confirm, the ones that change what the page says (prices, dates, key facts);
  never a list of every claim. Each item to confirm is a plain sentence the client understands without our notes ("how you spell
  a past teammate's name", never shorthand from our own notes).
  Never state a Launch Control price or a timeline.

{NO_FABRICATION}
{NO_TIME}
{VOICE}

{SHAPE}

Reply with ONLY the JSON object {{"site": ..., "proposal": ...}}."""


@dataclass
class Built:
    site: dict[str, Any]
    proposal: dict[str, Any]


def _allowed_links(cap: Capture, links: list[str], url: str | None) -> set[str]:
    allowed = {s.url.rstrip("/") for s in cap.sources}
    allowed |= {link.rstrip("/") for link in links}
    if url:
        allowed.add(url.rstrip("/"))
    return allowed


def _clean_text(value: Any) -> Any:
    if isinstance(value, str):
        return re.sub(r"\s*—\s*", ", ", value).replace("!", ".")
    if isinstance(value, list):
        return [_clean_text(v) for v in value]
    if isinstance(value, dict):
        return {k: (v if k in ("href", "src", "id", "path", "section", "kind") else _clean_text(v)) for k, v in value.items()}
    return value


def resolve(raw: dict[str, Any], cap: Capture, allowed: set[str]) -> dict[str, Any]:
    """Image ids -> stored images; links not from a source dropped; em-dashes and '!' cleaned."""
    images = {c.id: {**c.stored, "alt": c.alt} for c in cap.images}

    def img(v: Any) -> dict[str, Any] | None:
        return dict(images[v]) if isinstance(v, str) and v in images else None

    site = _clean_text(json.loads(json.dumps(raw)))
    brand = site.get("brand") or {}
    brand["logo"] = img(brand.get("logo"))
    if brand.get("logo") and not brand["logo"].get("alt"):
        brand["logo"]["alt"] = f"{brand.get('name', '')} logo"
    hero = site.get("hero") or {}
    hero["image"] = img(hero.get("image"))
    for section in site.get("sections") or []:
        if section.get("kind") == "story":
            section["image"] = img(section.get("image"))
        if section.get("kind") == "offers":
            for item in section.get("items") or []:
                item["image"] = img(item.get("image"))
        if section.get("kind") == "media":
            section["images"] = [i for i in (img(v) for v in section.get("images") or []) if i]
            section["links"] = [ln for ln in section.get("links") or [] if str(ln.get("href", "")).rstrip("/") in allowed and is_http_url(str(ln.get("href", "")))]
    contact = site.get("contact") or {}
    contact["links"] = [ln for ln in contact.get("links") or [] if str(ln.get("href", "")).rstrip("/") in allowed and is_http_url(str(ln.get("href", "")))]
    for key in ("email", "phone"):
        if contact.get(key) is None:
            contact[key] = ""
    return site


def to_ids(site: dict[str, Any], cap: Capture) -> dict[str, Any]:
    """The reverse of resolve, so a revision round sees ids rather than URLs."""
    by_src = {c.stored["src"]: c.id for c in cap.images}

    def back(v: Any) -> Any:
        if isinstance(v, dict) and "src" in v:
            return by_src.get(v["src"])
        if isinstance(v, list):
            return [back(x) for x in v]
        if isinstance(v, dict):
            return {k: back(x) for k, x in v.items()}
        return v

    return back(json.loads(json.dumps(site)))


def copy_problems(site: SiteContent, proposal: ProposalContent) -> list[str]:
    """Time/speed words in the copy we wrote (the client's own facts, such as schedules, are skipped)."""
    ours: list[str] = [proposal.headline, proposal.intro]
    for s in proposal.sections:
        ours += [s.title, s.body, *s.points]
    ours += [site.hero.title, site.hero.body, site.inquiry.title, site.inquiry.body, site.inquiry.reply.subject,
             site.inquiry.reply.body, site.inquiry.booking.title, site.inquiry.booking.body]
    ours += [sec.intro for sec in site.sections if hasattr(sec, "intro")]
    hits: set[str] = set()
    for text in ours:
        hits |= set(time_word_hits(re.sub(r"instant reply", " ", text, flags=re.I), [site.brand.name]))
    return [f"Time or speed word in our copy: '{h}'. Rewrite that sentence without it." for h in sorted(hits)]


def _obj(value: Any) -> dict[str, Any]:
    """A part of the reply as an object: tool inputs sometimes carry a nested object as JSON text."""
    if isinstance(value, str) and value.strip().startswith("{"):
        value = json.loads(value)
    if not isinstance(value, dict):
        raise ValueError("expected a JSON object for 'site' and for 'proposal'")
    return value


def validate(raw: dict[str, Any], cap: Capture, allowed: set[str]) -> tuple[SiteContent, ProposalContent]:
    site = SiteContent.model_validate(resolve(_obj(raw.get("site") or {}), cap, allowed))
    proposal = ProposalContent.model_validate(_clean_text(_obj(raw.get("proposal") or {})))
    return site, proposal


def _generate(asker: Asker, system: str, content: list[dict[str, Any]], cap: Capture, allowed: set[str]) -> Built:
    """Ask, validate, and on a schema error ask once more with the errors."""
    reply = asker.ask(system, content, 16000)
    for attempt in (1, 2):
        try:
            site, proposal = validate(parse_json(reply), cap, allowed)
            problems = copy_problems(site, proposal)
            if problems and attempt == 1:
                raise ValueError("; ".join(problems))
            return Built(dump(site), dump(proposal))
        except (ValueError, ValidationError) as exc:
            if attempt == 2:
                raise
            errors = str(exc)[:3000]
            log.info("proposal build: fixing the content (%s)", errors[:200])
            reply = asker.ask(system, [*content, {"type": "text", "text": f"Your previous reply:\n{reply}\n\nIt failed these checks:\n{errors}\n\nReply with the corrected full JSON only."}], 16000)
    raise RuntimeError("unreachable")


def build(asker: Asker, cap: Capture, brief: str, name: str, dirn: dict[str, Any], url: str | None, links: list[str]) -> Built:
    allowed = _allowed_links(cap, links, url)
    images = "\n".join(f"- {c.id}: {c.kind}, {c.stored['width']}x{c.stored['height']}, from {c.page}, alt: {c.alt or '-'}" for c in cap.images) or "none"
    content = [{"type": "text", "text": (
        f"Company: {name}\n\nDesign direction (follow it):\n{json.dumps(dirn, indent=1)}\n\n"
        f"Images you may use (by id):\n{images}\n\nLinks you may use (only these):\n" + "\n".join(sorted(allowed)) +
        f"\n\nSources:\n{sources_text(cap, brief)}\n\nWrite the JSON now."
    )}]
    return _generate(asker, BUILD_SYSTEM, content, cap, allowed)


def revise(asker: Asker, cap: Capture, brief: str, name: str, built: Built, review: dict[str, Any], url: str | None, links: list[str]) -> Built:
    allowed = _allowed_links(cap, links, url)
    defects = "\n".join(f"- [{d.get('area', '')}] {d.get('problem', '')} -> {d.get('fix', '')}" for d in review.get("defects") or [])
    images = "\n".join(f"- {c.id}: {c.kind}, from {c.page}, alt: {c.alt or '-'}" for c in cap.images) or "none"
    current = {"site": to_ids(built.site, cap), "proposal": built.proposal}
    content = [{"type": "text", "text": (
        f"Company: {name}\n\nThe reviewer scored the current concept {review.get('score')}/10.\n"
        f"Summary: {review.get('summary', '')}\nDefects:\n{defects}\n\n"
        "Fix every defect, and every other instance of the same kind of problem, not just the one named. "
        "Layout, type and colours are set by the design direction: you fix problems through content (shorter or clearer "
        "headlines, better section order, better image choices, tighter copy, clearer offers, better fields).\n\n"
        f"Images you may use (by id):\n{images}\n\nLinks you may use (only these):\n" + "\n".join(sorted(allowed)) +
        f"\n\nCurrent content:\n{json.dumps(current)}\n\nSources:\n{sources_text(cap, brief)}\n\nReply with the full revised JSON only."
    )}]
    return _generate(asker, BUILD_SYSTEM, content, cap, allowed)
