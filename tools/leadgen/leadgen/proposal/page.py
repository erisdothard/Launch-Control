"""Step 6 of the method: write the whole page. After the content loop has a final site_content, Claude
(Opus) writes the company's site as one complete HTML document, the way the hand-built ones are made:
under the site rules (site_rules.md), from the brief, the captured pages, the approved images and the
direction, with the final site_content as its facts.

Each round: write (or revise from the last round's notes), refuse it on the static checks below (one
retry with the problems), upload the fonts it names, render and measure it (page_check.check), and have
a reviewer score it. At most MAX_ROUNDS rounds; the best round that passes the hard checks is stored and
its path returned. When no round passes them, nothing is stored and the CRM keeps the template.

Static checks: a full document with an inline <style>; no external scripts, stylesheets, frames, forms
or network calls; every URL in it is one it was given (an approved image, a bundled font, a source
link); mailto:/tel: only to an address or number from the sources; no time or speed claims that are
not the client's own sentences; no disclaimer, draft or agency wording; none of the banned fonts.
"""

from __future__ import annotations

import html as htmlmod
import json
import logging
import re
from collections.abc import Callable
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

from leadgen.copy_rules import time_word_hits
from leadgen.proposal import page_assets as assets
from leadgen.proposal import page_check
from leadgen.proposal.build import Asker, parse_json, sources_text
from leadgen.proposal.capture import Capture

log = logging.getLogger(__name__)

MODEL = "claude-opus-5-5"
MAX_ROUNDS = 3
PASS_SCORE = 8.0
MAX_HTML_BYTES = 800_000
WRITE_TOKENS = 48000
RULES_PATH = Path(__file__).with_name("site_rules.md")


def load_rules() -> str:
    return RULES_PATH.read_text(encoding="utf-8")


RULES = load_rules()

BANNED_FONTS = ("Inter", "Roboto", "Geist", "Space Grotesk", "Poppins", "Montserrat", "Playfair", "Newsreader", "Fraunces",
                "Bebas", "Courier Prime", "JetBrains Mono", "DM Sans", "Instrument Serif", "Bricolage", "IBM Plex")
NOT_THEIRS = re.compile(r"\b(launch control|syntra|homepage concept|website concept|concept site|site concept|not affiliated|"
                        r"draft|working demo|mock-?up|lorem ipsum)\b", re.I)
FORBIDDEN_TAGS = re.compile(r"<\s*(iframe|object|embed|base|form|frame|frameset|applet|link)\b", re.I)
NETWORK_JS = re.compile(r"\b(fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource|import\s*\(|localStorage|sessionStorage|"
                        r"document\.cookie|navigator\.serviceWorker)", re.I)
XML_NS = "http://www.w3.org/"  # SVG and XHTML namespace names, never fetched
URL = re.compile(r"https?://[^\s\"'<>()\\]+", re.I)
MAILTO = re.compile(r"mailto:([^\"'?\s>]+)", re.I)
TEL = re.compile(r"tel:([^\"'\s>]+)", re.I)
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE = re.compile(r"\+?\d[\d\s().-]{7,}\d")

SYSTEM = """You are a senior web designer and front-end developer. You build ONE website for one company, as one
complete HTML document, to the site rules below. It is that company's own site: it speaks as them and carries
no other firm's name, no disclaimer, and no "concept", "draft" or "demo" wording.

The document:
- Starts with <!doctype html>; has <html lang="en">, <head> with <meta charset="utf-8">, a viewport meta, a
  <title> with the company's name and <meta name="robots" content="noindex">; all CSS in one inline <style>.
- Fonts: only the families listed, by their @font-face rules exactly as given (copy the URLs exactly). At
  most two families. No other font source.
- Images: only the image URLs listed, exactly as given, each with its real width and height attributes, alt
  text, loading="lazy" below the first screen. Never show an image wider than its file (half its file width
  in CSS pixels on a phone). A photo appears once. Logos stay logos (header, footer, sign-size mark).
- Links: only the links listed. Calls and email: tel: and mailto: links to the phone and email from the
  sources (put a call bar on phones when there is a phone). No forms: a visitor inquires by calling,
  writing, or following one of their own links.
- No external scripts, stylesheets, frames or trackers. A small inline script is allowed only for page
  behaviour (a menu toggle); it never makes network calls or uses storage or cookies.
- Facts: every name, number, date, price, place and quote comes from the facts and sources given. Leave out
  anything marked "confirm": true and every line in toConfirm: when unsure, cut it.
- Responsive from 360px up; nothing wider than the screen; tap targets 44px or more.

Return the whole document as {"html": "<!doctype html>..."}.

THE SITE RULES:
"""


@dataclass
class Round:
    no: int
    html: str | None
    problems: list[str] = field(default_factory=list)
    checks: dict[str, Any] | None = None
    shots: page_check.PageShots | None = None
    result: dict[str, Any] | None = None

    @property
    def usable(self) -> bool:
        return self.html is not None and not self.problems and bool(self.checks) and bool(self.checks.get("hard_passed"))

    @property
    def score(self) -> float:
        return float((self.result or {}).get("score") or 0.0)

    def record(self) -> dict[str, Any]:
        r = self.result or {}
        return {"round": self.no, "score": r.get("score"), "summary": r.get("summary", ""), "problems": self.problems[:10],
                "defects": (r.get("defects") or [])[:12], "hard_passed": bool(self.checks and self.checks.get("hard_passed")),
                "qa_passed": bool(self.checks and self.checks.get("passed"))}


@dataclass(frozen=True)
class PageResult:
    path: str
    score: float
    summary: str
    notes: str
    shots: page_check.PageShots
    history: list[dict[str, Any]]


@dataclass(frozen=True)
class Allowed:
    """What the page may point at."""

    images: frozenset[str]
    fonts: frozenset[str]
    links: frozenset[str]
    emails: frozenset[str]
    phones: frozenset[str]  # last ten digits
    source: str  # normalised source text, for the client's own sentences


def _norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip().lower()


def _digits(text: str) -> str:
    return re.sub(r"\D", "", text)[-10:]


def allowed_for(cap: Capture, brief: str, site: dict[str, Any], links: set[str], files: assets.Files) -> Allowed:
    text = sources_text(cap, brief, limit=200_000)
    contact = site.get("contact") or {}
    emails = {e.lower() for e in EMAIL.findall(text)} | ({contact["email"].lower()} if contact.get("email") else set())
    phones = {_digits(p) for p in PHONE.findall(text)} | ({_digits(contact["phone"])} if contact.get("phone") else set())
    return Allowed(
        images=frozenset(c.stored["src"] for c in cap.images),
        fonts=frozenset(assets.font_urls(files)),
        links=frozenset(link.rstrip("/") for link in links),
        emails=frozenset(emails),
        phones=frozenset(p for p in phones if len(p) >= 7),
        source=_norm(text),
    )


class _Text(HTMLParser):
    """The visible text of a page, one chunk per text node (script and style skipped)."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.chunks: list[str] = []
        self.skip = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag in ("script", "style"):
            self.skip += 1
        for name, value in attrs:
            if name in ("alt", "title", "aria-label") and value:
                self.chunks.append(value)

    def handle_endtag(self, tag: str) -> None:
        if tag in ("script", "style") and self.skip:
            self.skip -= 1

    def handle_data(self, data: str) -> None:
        if not self.skip and data.strip():
            self.chunks.append(data)


def visible_text(doc: str) -> list[str]:
    parser = _Text()
    parser.feed(doc)
    return parser.chunks


def time_problems(doc: str, allowed: Allowed, name: str) -> list[str]:
    """Time or speed words in sentences the page wrote. The client's own sentences (found in the sources) stay."""
    bad: set[str] = set()
    for chunk in visible_text(doc):
        for sentence in re.split(r"(?<=[.!?])\s+", chunk):
            hits = time_word_hits(re.sub(r"instant reply", " ", sentence, flags=re.I), [name])
            if hits and _norm(sentence) not in allowed.source:
                bad |= set(hits)
    return [f"Time or speed word in the page's copy: '{h}'. Rewrite that sentence without it." for h in sorted(bad)]


def problems(doc: str, allowed: Allowed, name: str) -> list[str]:
    """Everything the static checks refuse in a page; empty when it may be rendered."""
    out: list[str] = []
    if len(doc.encode("utf-8")) > MAX_HTML_BYTES:
        out.append(f"The page is larger than {MAX_HTML_BYTES} bytes. Cut it down.")
    head = doc.lstrip()[:200].lower()
    if not head.startswith("<!doctype html"):
        out.append("The document must start with <!doctype html>.")
    for part in ("<html", "<head", "<body", "<style"):
        if part not in doc.lower():
            out.append(f"The document has no {part}> element.")
    if m := FORBIDDEN_TAGS.search(doc):
        out.append(f"Not allowed: <{m.group(1).lower()}> (no frames, forms, embeds, base or link tags).")
    if re.search(r"<script\b[^>]*\bsrc\s*=", doc, re.I):
        out.append("No external scripts.")
    if re.search(r"http-equiv\s*=\s*[\"']?refresh", doc, re.I):
        out.append("No meta refresh.")
    if re.search(r"@import\b", doc, re.I):
        out.append("No @import in CSS.")
    scripts = " ".join(re.findall(r"<script\b[^>]*>(.*?)</script>", doc, re.I | re.S))
    if m := NETWORK_JS.search(scripts):
        out.append(f"Scripts may not use {m.group(1).strip()}.")
    foreign = []
    for raw in URL.findall(doc):
        url = htmlmod.unescape(raw).rstrip(".,;")
        if url in allowed.images or url in allowed.fonts or url.rstrip("/") in allowed.links or url.startswith(XML_NS):
            continue
        foreign.append(url)
    for url in sorted(set(foreign))[:10]:
        out.append(f"URL not given to you: {url[:160]}. Use only the image, font and link URLs listed, exactly.")
    for addr in MAILTO.findall(doc):
        if htmlmod.unescape(addr).lower() not in allowed.emails:
            out.append(f"mailto: to an address not in the sources: {addr[:80]}.")
    for num in TEL.findall(doc):
        if _digits(htmlmod.unescape(num)) not in allowed.phones:
            out.append(f"tel: to a number not in the sources: {num[:40]}.")
    words = " ".join(visible_text(doc))
    if m := NOT_THEIRS.search(words):
        out.append(f"Wording that is not theirs: '{m.group(0)}'. The page is their own site: no disclaimer, draft or agency wording.")
    styles = " ".join(re.findall(r"<style\b[^>]*>(.*?)</style>", doc, re.I | re.S)) + " " + " ".join(re.findall(r"style\s*=\s*\"([^\"]*)\"", doc, re.I))
    for font in BANNED_FONTS:
        if re.search(rf"(?<![\w-]){re.escape(font)}(?![\w-])", styles, re.I):
            out.append(f"Banned font: {font}. Use only the families listed.")
    out += time_problems(doc, allowed, name)
    return out


def html_of(reply: str) -> str:
    try:
        data = json.loads(reply)
    except ValueError:
        stripped = reply.strip()
        if stripped.lower().startswith("<!doctype"):
            return stripped
        data = parse_json(reply)
    doc = data.get("html") if isinstance(data, dict) else None
    if not isinstance(doc, str) or not doc.strip():
        raise ValueError("the reply has no html")
    return doc.strip()


def brief_text(cap: Capture, brief: str, name: str, place: str, dirn: dict[str, Any], site: dict[str, Any],
               links: set[str], files: assets.Files) -> str:
    """Everything the writer builds from, as one text block (images are shown after it)."""
    return (
        f"Company: {name}{f' ({place})' if place else ''}\n\n"
        f"Design direction (colours, logo, hero and look already chosen for them):\n{json.dumps(dirn, indent=1)}\n\n"
        f"The facts, as the site's content was written and checked (use these; respect confirm flags and toConfirm):\n"
        f"{json.dumps(site, indent=1)}\n\n"
        f"Images you may use (exact URLs only):\n{assets.describe_images(cap.images)}\n\n"
        f"Fonts you may use (copy one or two of these @font-face rules exactly):\n{assets.font_menu(files)}\n\n"
        f"Links you may use (only these, plus tel: and mailto: to their own number and address):\n" + "\n".join(sorted(links)) +
        f"\n\nSources:\n{sources_text(cap, brief)}"
    )


def write(asker: Asker, content: list[dict[str, Any]], allowed: Allowed, name: str,
          previous: str | None = None, notes: list[str] | None = None) -> tuple[str, list[str]]:
    """One page from the writer, retried once with the static problems. Returns (html, remaining problems)."""
    ask = list(content)
    if previous is not None:
        listed = "\n".join(f"- {n}" for n in notes or [])
        ask.append({"type": "text", "text": f"Your previous page:\n{previous}\n\nFix every one of these, and every other instance of the "
                                            f"same kind of problem:\n{listed}\n\nReturn the whole revised document."})
    else:
        ask.append({"type": "text", "text": "Write the page now."})
    doc = html_of(asker.ask(SYSTEM + RULES, ask, WRITE_TOKENS))
    found = problems(doc, allowed, name)
    if found:
        log.info("proposal page: fixing %d static problems", len(found))
        retry = [*content, {"type": "text", "text": f"Your page:\n{doc}\n\nIt failed these checks:\n" + "\n".join(f"- {p}" for p in found) +
                            "\n\nReturn the whole corrected document."}]
        doc = html_of(asker.ask(SYSTEM + RULES, retry, WRITE_TOKENS))
        found = problems(doc, allowed, name)
    return doc, found


def _notes(rnd: Round) -> list[str]:
    if rnd.problems:
        return rnd.problems
    defects = (rnd.result or {}).get("defects") or []
    return [f"[{d.get('area', '')}] {d.get('problem', '')} -> {d.get('fix', '')}" for d in defects] or ["Raise it to the approved pages' standard."]


def make_page(asker: Asker, browser: Any, files: assets.Files, cap: Capture, brief: str, name: str, place: str,
              dirn: dict[str, Any], site: dict[str, Any], links: set[str], image_blocks: list[dict[str, Any]],
              progress: Callable[[str], None] = lambda _t: None) -> tuple[PageResult | None, list[dict[str, Any]]]:
    """Up to MAX_ROUNDS rounds; the best round that passes the hard checks is stored. Returns (result or None, history)."""
    allowed = allowed_for(cap, brief, site, links, files)
    content = [{"type": "text", "text": brief_text(cap, brief, name, place, dirn, site, links, files)}, *image_blocks]
    context = f"Company: {name}.\nDesign direction: {dirn.get('summary', '')}\nFacts it was built from:\n{json.dumps(site)[:12000]}"
    fonts = assets.FontUploader(files)
    rounds: list[Round] = []
    for no in range(1, MAX_ROUNDS + 1):
        progress(f"writing the page, round {no}")
        last = rounds[-1] if rounds else None
        rnd = Round(no, None)
        try:
            doc, found = write(asker, content, allowed, name, last.html if last and last.html else None, _notes(last) if last else None)
            rnd.html, rnd.problems = doc, found
            if not found:
                fonts.upload_used(doc)
                progress(f"checking the page, round {no}")
                checked = page_check.check(browser, doc, files.public_url(""))
                rnd.checks, rnd.shots = checked.checks, checked.shots
                rnd.result = page_check.review(asker, RULES, checked.shots, checked.checks, context)
        except Exception as exc:  # a failed round is recorded; the next round starts from the last good page
            log.warning("proposal page: round %d failed", no, exc_info=True)
            rnd.problems = [*rnd.problems, f"The round failed: {type(exc).__name__}: {str(exc)[:200]}"]
        rounds.append(rnd)
        log.info("proposal page: round %d scored %.1f (usable: %s)", no, rnd.score, rnd.usable)
        if rnd.usable and rnd.score >= PASS_SCORE:
            break
    history = [r.record() for r in rounds]
    usable = [r for r in rounds if r.usable]
    if not usable:
        log.warning("proposal page: no round passed the hard checks; the template stays")
        return None, history
    best = max(usable, key=lambda r: r.score)
    assert best.html is not None and best.shots is not None and best.result is not None
    path = assets.store_page(files, best.html)
    notes = "\n".join([best.result.get("summary", ""), *(f"- {d.get('area', '')}: {d.get('problem', '')}" for d in best.result.get("defects") or [])])
    return PageResult(path, best.score, best.result.get("summary", ""), notes.strip()[:7900], best.shots, history), history
