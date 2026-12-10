"""Step 4 of the method: automated review against a reference. The live concept page is screenshot at
1440 and 390 wide and scored by a Claude vision reviewer, side by side with the company's current site
(when there is one). The concept is judged as that company's own site, for its trade. 8/10 passes.
"""

from __future__ import annotations

import json
import logging
import re
from dataclasses import dataclass
from typing import Any

from PIL import Image

from leadgen.proposal import media
from leadgen.proposal.build import Asker, parse_json

log = logging.getLogger(__name__)

PASS_SCORE = 8.0
REVIEW_SYSTEM = """You are a strict visual and editorial reviewer of websites. You review a CONCEPT website built for one
company, before a person shows it to them. It is meant to be that company's own site: it should look like
it belongs to them and to their trade, and carry no other firm's name or house style. You see: the concept
at desktop width (1440) in pieces from the top, the concept on a phone (390 wide), and the company's
current site if it has one.

Score 0-10 (one decimal) against these, in order of weight:
1. Clarity: in one glance at the hero a visitor knows who this is and what they can buy or do. Offers are
   easy to tell apart. Each has a clear way to inquire.
2. It is theirs: unmistakably THIS company: their name, their logo and photos where available, their
   colours, a ground and type that fit their trade. When they have a current site, the concept is clearly
   the same brand and clearly better than it. Nothing from another brand. Images are sharp and relevant.
3. Craft: a good studio would be glad to show it: clear hierarchy, rhythm and spacing. No broken layout,
   overflow, clipped or orphaned text, cramped or empty areas, unreadable contrast, awkward line breaks.
4. Phone: readable, tappable, nothing too long or too dense on a 390px screen.
5. Honesty: facts that need confirmation are marked "To confirm"; nothing reads as invented. The small
   "Draft" tag in a corner and the "Working demo. Nothing is sent." note are required, not defects.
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


# The checks of ~/.claude/tools/site-qa/shots.mjs, run on the live concept: sideways overflow, broken
# images, SOFT images (file pixels fewer than the pixels they fill, which is what looks blurry), the
# tallest band with nothing in it, and console errors. Nothing is clicked.
QA_JS = """async (dpr) => {
  const broken = [...document.images].filter(i => !i.complete || i.naturalWidth === 0).map(i => i.src.split('/').pop());
  // The page root clips sideways overflow, so scrollWidth never grows: measure the elements themselves.
  let right = 0;
  for (const e of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(e); if (cs.position === 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') continue;
    const b = e.getBoundingClientRect(); if (b.width > 0 && b.height > 0 && b.right > right) right = b.right;
  }
  const overflow = Math.max(0, Math.round(Math.max(right, document.documentElement.scrollWidth) - window.innerWidth));
  const soft = [];
  for (const i of document.images) {
    const rw = i.getBoundingClientRect().width;
    if (!rw || !i.currentSrc || i.currentSrc.endsWith('.svg')) continue;
    const fw = await new Promise(res => { const t = new Image(); t.onload = () => res(t.naturalWidth); t.onerror = () => res(0); t.src = i.currentSrc; });
    const need = rw * Math.min(dpr, 2);
    if (fw && fw / need < 0.9) soft.push(`${(i.alt || i.currentSrc.split('/').pop()).slice(0, 60)}: file ${fw}px fills ${Math.round(need)}px`);
  }
  const ys = [];
  for (const e of document.querySelectorAll('h1,h2,h3,h4,p,li,img,svg,a,button,figure,video,canvas,input,select,dt,dd,blockquote')) {
    const b = e.getBoundingClientRect(); if (b.height > 0 && b.width > 0) ys.push([b.top + scrollY, b.bottom + scrollY]);
  }
  ys.sort((a, b) => a[0] - b[0]); let gap = 0, end = ys.length ? ys[0][1] : 0;
  for (const [t, bt] of ys) { if (t - end > gap) gap = t - end; end = Math.max(end, bt); }
  return { broken, overflow, soft, gap: Math.round(gap) };
}"""

EMPTY_BAND_MAX = 320
QA_VIEWS: tuple[tuple[str, dict[str, Any], int], ...] = (
    ("desktop", {"viewport": {"width": 1440, "height": 900}}, 1),
    ("phone", {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True}, 3),
)


def qa(browser: Any, url: str) -> dict[str, Any]:
    """The page as a visitor gets it, measured at 1440 and on a phone. `passed` is true only when
    nothing overflows, no image is broken or soft, no band is empty and the console is clean."""
    views: dict[str, Any] = {}
    for key, kw, dpr in QA_VIEWS:
        ctx = browser.new_context(**kw)
        try:
            page = ctx.new_page()
            # Script errors only: a console line about a favicon or a font is not something content can fix.
            errors: list[str] = []
            page.on("pageerror", lambda e, errors=errors: errors.append(str(e)[:160]))
            page.goto(url, wait_until="networkidle", timeout=60_000)
            page.evaluate("async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); await new Promise(r => setTimeout(r, 90)); } scrollTo(0, 0); }")
            page.wait_for_timeout(1200)
            found = page.evaluate(QA_JS, dpr)
            view = {"overflow": int(found.get("overflow") or 0), "broken": list(found.get("broken") or [])[:10],
                    "soft": list(found.get("soft") or [])[:10], "gap": int(found.get("gap") or 0), "errors": errors[:5]}
            views[key] = {**view, "failed": failed_checks(view)}
        finally:
            ctx.close()
    return {"views": views, "passed": not any(v["failed"] for v in views.values())}


def failed_checks(view: dict[str, Any]) -> list[str]:
    """Which checks a view failed, by name (the lead page shows these)."""
    return [name for name, bad in (("overflow", view.get("overflow", 0) > 0), ("broken", bool(view.get("broken"))),
                                   ("soft", bool(view.get("soft"))), ("gap", view.get("gap", 0) > EMPTY_BAND_MAX),
                                   ("errors", bool(view.get("errors")))) if bad]


def qa_unavailable(reason: str) -> dict[str, Any]:
    """The checks could not run at all, which is itself a failure: a page that cannot be measured
    (it timed out, it did not load) must not pass on looks alone."""
    return {"views": {}, "passed": False, "error": reason[:200]}


def qa_defects(checks: dict[str, Any] | None) -> list[dict[str, str]]:
    """Each failed check as a defect the builder can fix through content."""
    out: list[dict[str, str]] = []
    if (checks or {}).get("error"):
        out.append({"area": "page", "problem": f"The page could not be measured: {checks['error']}",
                    "fix": "Remove any image or link that fails to load and keep the page simple."})
    for key, v in ((checks or {}).get("views") or {}).items():
        if v.get("overflow", 0) > 0:
            out.append({"area": key, "problem": f"The page scrolls sideways by {v['overflow']}px on {key}.",
                        "fix": "Shorten the longest unbroken words, labels and button text."})
        for name in v.get("broken") or []:
            out.append({"area": "images", "problem": f"An image does not load on {key}: {name}.", "fix": "Remove that image or use another."})
        for name in v.get("soft") or []:
            out.append({"area": "images", "problem": f"An image is shown larger than its file on {key}, so it looks blurry ({name}).",
                        "fix": "Use a larger photo in that place, move this one to a smaller place, or leave the place without a photo."})
        if v.get("gap", 0) > EMPTY_BAND_MAX:
            out.append({"area": key, "problem": f"There is an empty band {v['gap']}px tall on {key}.",
                        "fix": "Even out the copy in that section so no column or card is left mostly empty."})
        for err in v.get("errors") or []:
            out.append({"area": key, "problem": f"The browser console reports an error on {key}: {err}", "fix": "Remove the image or link that fails."})
    return out


def with_qa(result: dict[str, Any], checks: dict[str, Any] | None) -> dict[str, Any]:
    """The review with the measured checks in it. A page that fails a check cannot pass, whatever it scored."""
    if checks is None:
        return result
    found = qa_defects(checks)
    score = min(result["score"], round(PASS_SCORE - 0.1, 1)) if found or not checks.get("passed", True) else result["score"]
    return {**result, "score": score, "defects": [*found, *(result.get("defects") or [])][:20], "qa": checks}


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
            "defects": json.loads(json.dumps(result.get("defects") or []))[:12],
            "qa_passed": (result.get("qa") or {}).get("passed")}
