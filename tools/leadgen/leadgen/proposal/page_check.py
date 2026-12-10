"""Checks and review for a written page, run before it is stored.

The page is opened in the worker's headless Chromium as a visitor gets it from the CRM: served from one
address with the CRM's sandbox policy, its fonts and images loading from storage. It is measured with
the checks of ~/.claude/tools/site-qa/shots.mjs (the same script as review.QA_JS): at 390x844 (3x)
and 1440x900 it reports sideways overflow, broken images, soft images (shown wider than the file's
pixels; at 2x on a phone), the tallest empty band and console errors. Overflow, broken images and
errors are hard failures: a page with any of them is never used. Then a reviewer scores the phone
and desktop screenshots against the site rules.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Any
from urllib.parse import urlsplit

from leadgen.proposal import media
from leadgen.proposal import review as reviewer
from leadgen.proposal.build import Asker, parse_json

log = logging.getLogger(__name__)

PAGE_URL = "https://page.check/"


def page_csp(storage_origin: str) -> str:
    """The policy the CRM serves the stored page with (crm/src/lib/proposals/sitePage.ts, sitePageCsp): the
    check runs under the same one, so a page that needs anything else fails here first. Keep them in step."""
    host = urlsplit(storage_origin)
    origin = f"{host.scheme}://{host.netloc}"
    return "; ".join([
        "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox", "default-src 'none'",
        f"img-src {origin}", f"font-src {origin}", "style-src 'unsafe-inline'", "script-src 'unsafe-inline'",
        "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "frame-ancestors 'none'",
    ])
HARD = ("overflow", "broken", "errors")
VIEWS: tuple[tuple[str, dict[str, Any], int], ...] = (
    ("phone", {"viewport": {"width": 390, "height": 844}, "device_scale_factor": 3, "is_mobile": True, "has_touch": True}, 3),
    ("desktop", {"viewport": {"width": 1440, "height": 900}}, 1),
)
SCROLL_JS = ("async () => { for (let y = 0; y < document.body.scrollHeight; y += 500) { scrollTo(0, y); "
             "await new Promise(r => setTimeout(r, 90)); } await new Promise(r => setTimeout(r, 1200)); scrollTo(0, 0); }")


@dataclass(frozen=True)
class PageShots:
    phone_full: bytes
    phone_view: bytes
    desktop_full: bytes
    desktop_view: bytes


@dataclass(frozen=True)
class Checked:
    checks: dict[str, Any]  # {"views": {"phone": {...}, "desktop": {...}}, "passed": bool, "hard_passed": bool}
    shots: PageShots


def hard_failures(checks: dict[str, Any]) -> list[str]:
    """The hard checks a page failed, as "<view>: <check>"; a page that could not be measured fails."""
    if checks.get("error") or not checks.get("views"):
        return ["page: could not be measured"]
    return [f"{key}: {name}" for key, v in checks["views"].items() for name in v.get("failed") or [] if name in HARD]


def _route(html: str, allow_prefix: str) -> Any:
    """Every request the page makes: the page itself, and its own files under this proposal's storage
    folder. Anything else (another host, the cloud metadata address, localhost) is aborted, so a page
    written from scraped text can't reach out from the worker."""
    def handle(route: Any) -> None:
        url = route.request.url
        path = url.split("?")[0]
        if path == PAGE_URL:
            route.fulfill(status=200, body=html, headers={"content-type": "text/html; charset=utf-8",
                                                          "content-security-policy": page_csp(allow_prefix)})
        elif allow_prefix and url.startswith(allow_prefix):
            route.continue_()
        else:
            route.abort()
    return handle


def check(browser: Any, html: str, allow_prefix: str) -> Checked:
    """The page measured and screenshot at both sizes, phone first."""
    views: dict[str, Any] = {}
    shots: dict[str, bytes] = {}
    for key, kw, dpr in VIEWS:
        ctx = browser.new_context(**kw)
        try:
            ctx.route("**/*", _route(html, allow_prefix))
            page = ctx.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e, errors=errors: errors.append(str(e)[:160]))
            page.on("console", lambda m, errors=errors: errors.append(m.text[:160]) if m.type == "error" else None)
            page.goto(PAGE_URL, wait_until="networkidle", timeout=60_000)
            page.evaluate(SCROLL_JS)
            page.wait_for_timeout(1600)
            found = page.evaluate(reviewer.QA_JS, dpr)
            view = {"overflow": int(found.get("overflow") or 0), "broken": list(found.get("broken") or [])[:10],
                    "soft": list(found.get("soft") or [])[:10], "gap": int(found.get("gap") or 0), "errors": errors[:5]}
            views[key] = {**view, "failed": reviewer.failed_checks(view)}
            shots[f"{key}_view"] = page.screenshot(type="png")
            shots[f"{key}_full"] = page.screenshot(type="png", full_page=True)
        finally:
            ctx.close()
    checks = {"views": views, "passed": not any(v["failed"] for v in views.values())}
    checks["hard_passed"] = not hard_failures(checks)
    return Checked(checks, PageShots(**shots))


def check_defects(checks: dict[str, Any]) -> list[dict[str, str]]:
    """Each failed check as a fix the writer makes in the HTML and CSS."""
    out: list[dict[str, str]] = []
    if checks.get("error"):
        out.append({"area": "page", "problem": f"The page could not be measured: {checks['error']}", "fix": "Keep the page static and simple."})
    for key, v in (checks.get("views") or {}).items():
        if v.get("overflow", 0) > 0:
            out.append({"area": key, "problem": f"The page scrolls sideways by {v['overflow']}px on {key}.",
                        "fix": "Find the element wider than the screen: give it max-width:100%, let long words wrap, drop fixed widths."})
        for name in v.get("broken") or []:
            out.append({"area": "images", "problem": f"An image does not load on {key}: {name}.", "fix": "Use only the image URLs given, exactly."})
        for name in v.get("soft") or []:
            out.append({"area": "images", "problem": f"An image is shown larger than its file on {key} ({name}).",
                        "fix": "Cap that image's CSS width at its file width (half of it on a phone) or move it to a smaller place."})
        if v.get("gap", 0) > reviewer.EMPTY_BAND_MAX:
            out.append({"area": key, "problem": f"There is an empty band {v['gap']}px tall on {key}.", "fix": "Tighten that spacing."})
        for err in v.get("errors") or []:
            out.append({"area": key, "problem": f"The browser console reports an error on {key}: {err}",
                        "fix": "Remove the script or resource that fails (no storage, cookies or network calls)."})
    return out


REVIEW_SYSTEM = """You are a strict visual and editorial reviewer of websites. You review a website written for one
company, before a person shows it to them. It must read as that company's own site, built by a person to the
site rules below. You see the page on a phone (390 wide) in pieces from the top FIRST, then at desktop width
(1440), the measured checks, and the facts it was built from.

Score 0-10 (one decimal) on how well it meets the rules, weighted: phone first; one big real gesture of
theirs on the first screen; their colours and fitting type; facts only from the sources (anything that
reads invented is a serious defect); tight spacing, varied structure, none of the banned patterns; a clear
way to call or write to them; sharp images; no time or speed claims; no disclaimer or draft wording.

Anchors: 9-10 = matches the approved pages. 8 = ready to send, only taste-level nits. 6-7 = good bones,
visible problems. Below 6 = not presentable. Be strict: do not round up.

Reply with ONLY a JSON object:
{"score": number, "summary": "2-4 sentences", "defects": [{"area": "hero|layout|type|colour|images|copy|phone|contact", "problem": "...", "fix": "a concrete HTML/CSS or copy change"}], "strengths": ["..."]}
List every defect you see, most important first (empty list only at 9+).

THE SITE RULES:
"""


def _block(label: str, img: Any) -> list[dict[str, Any]]:
    return [{"type": "text", "text": label},
            {"type": "image", "source": {"type": "base64", "media_type": "image/jpeg", "data": media.jpeg_b64(img)}}]


def review(asker: Asker, rules: str, shots: PageShots, checks: dict[str, Any], context: str) -> dict[str, Any]:
    """The reviewer's score, summary and defects; measured failures come first and hold the score below a pass."""
    content: list[dict[str, Any]] = [{"type": "text", "text": context}]
    phone = media.tiles(shots.phone_full, 844 * 3, 6, width=520)
    for i, t in enumerate(phone, 1):
        content += _block(f"PAGE, phone 390, piece {i} of {len(phone)} from the top", t)
    desk = media.tiles(shots.desktop_full, 1000, 6, width=1100)
    for i, t in enumerate(desk, 1):
        content += _block(f"PAGE, desktop 1440, piece {i} of {len(desk)} from the top", t)
    measured = {k: {x: v[x] for x in ("overflow", "broken", "soft", "gap", "errors")} for k, v in (checks.get("views") or {}).items()}
    content.append({"type": "text", "text": f"Measured checks: {measured}\n\nReview the page now. JSON only."})
    data = parse_json(asker.ask(REVIEW_SYSTEM + rules, content, 8000))
    try:
        score = max(0.0, min(10.0, round(float(data.get("score")), 1)))
    except (TypeError, ValueError):
        raise ValueError("the reviewer gave no score") from None
    found = check_defects(checks)
    if found or not checks.get("passed"):
        score = min(score, round(reviewer.PASS_SCORE - 0.1, 1))
    defects = [*found, *[d for d in data.get("defects") or [] if isinstance(d, dict)]][:20]
    return {"score": score, "summary": re.sub(r"\s+", " ", str(data.get("summary") or ""))[:1500], "defects": defects,
            "strengths": [str(s)[:200] for s in data.get("strengths") or []][:8]}
