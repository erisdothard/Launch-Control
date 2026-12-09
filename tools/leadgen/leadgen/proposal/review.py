"""Step 4 of the method: automated review against a reference. The live concept page is screenshot at
1440 and 390 wide and scored by a Claude vision reviewer, side by side with the company's current site
(when there is one) and Launch Control's own site as the standard. 8/10 passes.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from PIL import Image

from leadgen.config import PACKAGE_ROOT
from leadgen.proposal import media
from leadgen.proposal.build import Asker, parse_json

log = logging.getLogger(__name__)

PASS_SCORE = 8.0
STANDARD_DIR = PACKAGE_ROOT / "assets" / "proposal"

REVIEW_SYSTEM = """You are the strict visual and editorial reviewer at Launch Control, a business development firm
that builds and runs websites and CRMs. You review a CONCEPT website the system built for a prospect
company, before a person shows it to them. You see: the concept at desktop width (1440) in pieces from the
top, the concept on a phone (390 wide), the company's current site if it has one, and Launch Control's own
site as the house standard (dark ground, silver type, square, ruled editorial panels, one bright panel).

The layout system is fixed and is ours: judge whether this company's content, images and colours sit well in it.

Score 0-10 (one decimal) against these, in order of weight:
1. Clarity: in one glance at the hero a visitor knows who this is and what they can buy or do. Offers are
   easy to tell apart. Each has a clear way to inquire.
2. Brand fidelity: it is unmistakably THIS company: their name, their logo and photos where available,
   their colours. Nothing from another brand. Images are sharp and relevant, not filler.
3. Craft: hierarchy, rhythm and spacing match the house standard. No broken layout, overflow, clipped or
   orphaned text, cramped or empty areas, unreadable contrast, awkward line breaks in headlines.
4. Phone: readable, tappable, nothing too long or too dense on a 390px screen.
5. Honesty: facts that need confirmation are marked "To confirm"; nothing reads as invented; it never
   pretends to be their live site (the "Concept by Launch Control" banner is required, not a defect).
6. Copy: plain and confident, no hype, no time or speed claims, short headlines.

Anchors: 9-10 = a premium agency would ship it. 8 = ready to show the client today, with only taste-level
nits. 6-7 = good bones, visible problems a client would notice. Below 6 = not presentable.
Be strict: do not round up.

Reply with ONLY a JSON object:
{"score": number, "summary": "2-4 sentences", "defects": [{"area": "hero|offers|story|schedule|media|inquiry|footer|phone|copy|images|colour", "problem": "...", "fix": "a content change that fixes it"}], "strengths": ["..."]}
List every defect you see, most important first (empty list only at 9+)."""


@dataclass(frozen=True)
class Shots:
    desktop_full: bytes
    mobile_full: bytes
    desktop_view: bytes
    mobile_view: bytes


def screenshot(browser: Any, url: str) -> Shots:
    """The concept at 1440 and 390 (2x), full page and first screen."""
    out: dict[str, bytes] = {}
    for key, kw in (("desktop", {"viewport": {"width": 1440, "height": 900}}),
                    ("mobile", {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 2, "is_mobile": True, "has_touch": True})):
        ctx = browser.new_context(**kw)
        try:
            page = ctx.new_page()
            resp = page.goto(url, wait_until="networkidle", timeout=60_000)
            if resp is None or resp.status >= 400:
                raise RuntimeError(f"concept page answered {resp.status if resp else 'nothing'} at {url}")
            page.evaluate("async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise(r => setTimeout(r, 80)); } scrollTo(0, 0); }")
            page.wait_for_timeout(600)
            out[f"{key}_view"] = page.screenshot(type="png")
            out[f"{key}_full"] = page.screenshot(type="png", full_page=True)
        finally:
            ctx.close()
    return Shots(**out)


def _standard() -> list[tuple[str, Image.Image]]:
    found = []
    for name, label in (("standard-desktop.jpg", "Launch Control's own site, desktop (the house standard)"),
                        ("standard-mobile.jpg", "Launch Control's own site, phone (the house standard)")):
        path: Path = STANDARD_DIR / name
        if path.exists():
            found.append((label, Image.open(path).convert("RGB")))
    return found


def _block(label: str, img: Image.Image) -> list[dict[str, Any]]:
    return [{"type": "text", "text": label},
            {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": media.jpeg_b64(img)}}]


def review(asker: Asker, shots: Shots, current_tiles: list[Image.Image], context: str) -> dict[str, Any]:
    content: list[dict[str, Any]] = [{"type": "text", "text": context}]
    desk = media.tiles(shots.desktop_full, 1000, 6, width=1100)
    for i, t in enumerate(desk, 1):
        content += _block(f"CONCEPT, desktop 1440, piece {i} of {len(desk)} from the top", t)
    phone = media.tiles(shots.mobile_full, 1700, 6, width=520)
    for i, t in enumerate(phone, 1):
        content += _block(f"CONCEPT, phone 390, piece {i} of {len(phone)} from the top", t)
    for i, t in enumerate(current_tiles[:2], 1):
        content += _block(f"THEIR CURRENT SITE, desktop, piece {i}", t)
    if not current_tiles:
        content.append({"type": "text", "text": "The company has no website of its own today."})
    for label, img in _standard():
        content += _block(label, img)
    content.append({"type": "text", "text": "Review the concept now. JSON only."})
    data = parse_json(asker.ask(REVIEW_SYSTEM, content, 8000))
    try:
        score = max(0.0, min(10.0, round(float(data.get("score")), 1)))
    except (TypeError, ValueError):
        raise ValueError("the reviewer gave no score") from None
    defects = [d for d in data.get("defects") or [] if isinstance(d, dict)][:20]
    return {"score": score, "summary": str(data.get("summary") or "")[:1500], "defects": defects,
            "strengths": [str(s)[:200] for s in data.get("strengths") or []][:8]}


def notes_text(result: dict[str, Any]) -> str:
    lines = [result.get("summary", "")]
    for d in result.get("defects") or []:
        lines.append(f"- {d.get('area', '')}: {d.get('problem', '')}")
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()[:7900]


def first_screen(png: bytes) -> media.Encoded | None:
    """A first-screen capture, re-encoded for the proposal page."""
    return media.normalise(png, max_edge=2880)


def history_entry(round_no: int, result: dict[str, Any]) -> dict[str, Any]:
    return {"round": round_no, "score": result["score"], "summary": result["summary"],
            "defects": json.loads(json.dumps(result.get("defects") or []))[:12]}
