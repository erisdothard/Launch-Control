"""The Build proposal queue: the CRM's lead page inserts a queued `proposals` row; this claims one at a
time and runs our method on it, writing progress to the row:

  1. capture    their site (screenshots, text), the links Max gave, logo, colours, photos  (capture.py)
  2. direction  the look of THEIR site: their images, colours, ground, type and shape     (build.py)
  3. build      the concept site's content and the one-page proposal                       (build.py)
  3b. sharpen   low-res photos the direction chose are upscaled where the tool exists   (media.py)
  4. review     screenshot the live concept at 1440 and 390, measure it (overflow, broken and
                soft images, empty bands, console errors), vision score vs their site
                and their trade                                                             (review.py)
  5. iterate    revise from the reviewer's notes until 8+/10, at most 3 reviews; the best
                round is kept, with every round's score and notes in review_history

Nothing is sent: the row ends 'ready' and Max reviews, edits and approves it in the CRM.
Runs in its own thread inside the worker (worker.serve), or once from the CLI (`leadgen proposal`).
"""

from __future__ import annotations

import logging
import os
import threading
import time
from collections.abc import Callable
from contextlib import AbstractContextManager
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

from leadgen.proposal import build as builder
from leadgen.proposal import media
from leadgen.proposal import review as reviewer
from leadgen.proposal.capture import Capture, capture
from leadgen.store import Store

log = logging.getLogger(__name__)

MAX_ROUNDS = 3
POLL_S = 15.0
DEFAULT_BASE = "https://crm.golaunchcontrol.com"


def render_base() -> str:
    """Where the worker opens the concept to review it: the CRM's public address."""
    return (os.environ.get("PROPOSAL_RENDER_BASE") or os.environ.get("CRM_PUBLIC_URL") or DEFAULT_BASE).rstrip("/")


def _now() -> str:
    return datetime.now(UTC).isoformat()


class ProposalRows:
    """The proposals table through the worker's service-role Store."""

    def __init__(self, store: Store) -> None:
        self.store = store

    def claim(self) -> dict[str, Any] | None:
        rows = self.store._req("POST", "rpc/claim_proposal", json={}).json()
        return rows[0] if rows else None

    def patch(self, proposal_id: str, **fields: Any) -> None:
        self.store._req("PATCH", "proposals", params={"id": f"eq.{proposal_id}"}, prefer="return=minimal",
                        json={**fields, "updated_at": _now()})

    def lead(self, lead_id: str) -> dict[str, Any]:
        rows = self.store._req("GET", "leads", params={"id": f"eq.{lead_id}", "select": "id,business_name,city,state,website"}).json()
        if not rows:
            raise RuntimeError("the lead was deleted")
        return rows[0]


def picked(cap: Capture, dirn: dict[str, Any]) -> Capture:
    """The capture narrowed to the images the direction chose, so the build and every revision can only
    place images that passed the design lead's check (no other brands' marks, no page screenshots)."""
    chosen = {dirn.get(k) for k in ("logo", "hero_image", "story_image")} | set(dirn.get("gallery") or [])
    return replace(cap, images=[c for c in cap.images if c.id in chosen])


HERO_MIN_W = 1400


def _placed_srcs(site: dict[str, Any]) -> set[str]:
    """Every image src placed in the site's sections."""
    found: set[str] = set()

    def walk(v: Any) -> None:
        if isinstance(v, dict):
            if isinstance(v.get("src"), str):
                found.add(v["src"])
            for x in v.values():
                walk(x)
        elif isinstance(v, list):
            for x in v:
                walk(x)

    walk(site.get("sections") or [])
    return found


def _scrub(v: Any, drop: set[str]) -> Any:
    """A copy with every image whose src is in `drop` removed: image slots become None, lists lose it."""
    if isinstance(v, dict):
        if isinstance(v.get("src"), str) and v["src"] in drop:
            return None
        return {k: _scrub(x, drop) for k, x in v.items()}
    if isinstance(v, list):
        kept = [_scrub(x, drop) for x in v]
        return [x for x, orig in zip(kept, v, strict=True) if not (x is None and isinstance(orig, dict) and "src" in orig)]
    return v


def _dedupe(v: Any, seen: set[str]) -> Any:
    """A copy where each image src appears once, at its first place in page order; later repeats go."""
    if isinstance(v, dict):
        src = v.get("src")
        if isinstance(src, str):
            if src in seen:
                return None
            seen.add(src)
            return v
        return {k: _dedupe(x, seen) for k, x in v.items()}
    if isinstance(v, list):
        kept = [_dedupe(x, seen) for x in v]
        return [x for x, orig in zip(kept, v, strict=True) if not (x is None and isinstance(orig, dict) and "src" in orig)]
    return v


def _even_offer_images(section: Any) -> Any:
    """Offer images on every card or on none: one card with a picture knocks the row out of line."""
    if not isinstance(section, dict) or section.get("kind") != "offers":
        return section
    items = section.get("items") or []
    if all(isinstance(i, dict) and i.get("image") for i in items):
        return section
    return {**section, "items": [{**i, "image": None} if isinstance(i, dict) else i for i in items]}


def cut_logo(cap: Capture, dirn: dict[str, Any], bucket: Any) -> Capture:
    """When the direction picks a mark that was captured as a photo (a JPEG logo on a dark square), store
    it again as a logo, so its flat ground is cleared and it sits on our ground instead of in a box."""
    logo = next((c for c in cap.images if c.id == dirn.get("logo")), None)
    if logo is None or logo.kind == "logo" or not logo.raw:
        return cap
    enc = media.normalise(logo.raw, keep_alpha=True)
    if enc is None or enc.content_type != "image/png":
        return replace(cap, images=[replace(c, kind="logo") if c is logo else c for c in cap.images])
    try:
        stored = bucket.put(enc, "logo")
    except Exception:  # keeping the boxed mark beats failing the run
        log.warning("proposal: could not store the cut-out logo", exc_info=True)
        return cap
    return replace(cap, images=[replace(c, kind="logo", stored=stored) if c is logo else c for c in cap.images])


SHARPEN_BELOW = 1600
SHARPEN_BUDGET_S = 420.0


def sharpen_photos(cap: Capture, dirn: dict[str, Any], bucket: Any) -> tuple[Capture, int]:
    """Playbook step 6: every photo the direction chose that is narrower than a full screen is upscaled
    and stored as a new file, where the sharpen tool exists. Returns the capture and how many changed."""
    binary = media.sharpen_bin()
    if not binary:
        return cap, 0
    chosen = {dirn.get("hero_image"), dirn.get("story_image"), *(dirn.get("gallery") or [])}
    images, count = [], 0
    started = time.monotonic()
    for c in cap.images:
        within_budget = time.monotonic() - started < SHARPEN_BUDGET_S
        if within_budget and c.id in chosen and c.kind == "photo" and c.raw and int(c.stored.get("width") or 0) < SHARPEN_BELOW:
            try:
                better = media.sharpen(c.raw, binary)
                enc = media.normalise(better, max_edge=2400) if better else None
                if enc and enc.width > int(c.stored.get("width") or 0):
                    c = replace(c, raw=better, stored=bucket.put(enc, "photo-sr"))
                    count += 1
            except Exception:  # a photo left as it was beats a failed run
                log.warning("proposal: could not sharpen %s", c.id, exc_info=True)
        images.append(c)
    return replace(cap, images=images), count


def playbook_record(cap: Capture, dirn: dict[str, Any], sharpened: int, checks: dict[str, Any] | None) -> dict[str, Any]:
    """What each step of the site playbook did on this run, for the lead page."""
    return {
        "inventory": {"pages": sum(1 for s in cap.sources if s.ok), "photos": sum(1 for c in cap.images if c.kind == "photo"),
                      "colours": len(cap.palette), "has_site": cap.current is not None},
        "look": builder.clean_design(dirn.get("design")),
        "images": {"sharpened": sharpened, "tool": media.sharpen_bin() is not None},
        "qa": checks,
    }


def _pin_brand(built: builder.Built, dirn: dict[str, Any], cap: Capture) -> builder.Built:
    """Colours, logo and the look come from the direction, whatever a build or revision wrote."""
    brand = {**built.site["brand"], "colors": dirn["colors"]}
    logo = next((c for c in cap.images if c.id == dirn.get("logo")), None)
    brand["logo"] = {**logo.stored, "alt": logo.alt or f"{brand.get('name', '')} logo"} if logo else None
    hero = dict(built.site["hero"])
    # A logo is never a photo: stretched into the hero or a section image it turns into a soft,
    # cropped wallpaper. The logo lives in the nav and footer only.
    logo_srcs = {c.stored["src"] for c in cap.images if c.kind == "logo"}
    sections = _scrub(built.site.get("sections") or [], logo_srcs)
    # The hero photo sits full-bleed behind the type: a logo or a drawing on white there is a crop.
    not_photos = {c.stored["src"] for c in cap.images if c.kind != "photo"}
    if hero.get("image") and hero["image"].get("src") in not_photos:
        hero["image"] = None
    # The same photo twice reads as "they only have one photo": a hero photo leaves the sections.
    if hero.get("image"):
        sections = _scrub(sections, {hero["image"]["src"]})
    # Even before dedupe (an uneven row frees its images for other sections) and after (dedupe can
    # make a row uneven again).
    sections = [_even_offer_images(s) for s in _dedupe([_even_offer_images(s) for s in sections], set())]
    built = builder.Built({**built.site, "sections": sections}, built.proposal)
    if not hero.get("image"):
        # A race team's first screen without a photo reads as a text document: use the best landscape
        # photo the direction approved, in its order of preference.
        # Full-bleed needs a sharp photo (an enlarged small one reads as soft), and a photo already
        # placed elsewhere on the page is not repeated in the hero.
        used = _placed_srcs(built.site)
        order = [dirn.get("hero_image"), *(dirn.get("gallery") or [])]
        by_id = {c.id: c for c in cap.images
                 if c.kind == "photo" and c.stored["width"] >= HERO_MIN_W and c.stored["width"] >= 1.2 * c.stored["height"]
                 and c.stored["src"] not in used}
        pick = next((by_id[i] for i in order if i in by_id), None)
        hero["image"] = {**pick.stored, "alt": pick.alt} if pick else None
    sections = _place_approved(built.site.get("sections") or [], hero, brand, dirn, cap)
    design = builder.clean_design(dirn.get("design"))
    return builder.Built({**built.site, "brand": brand, "design": design, "hero": hero, "sections": sections}, built.proposal)


MEDIA_MAX = 6


def _place_approved(sections: list[Any], hero: dict[str, Any], brand: dict[str, Any], dirn: dict[str, Any],
                    cap: Capture) -> list[Any]:
    """Every image the direction approved and the build left out gets a place: a story without a photo
    takes the approved story photo (or the next approved photo), and the rest join the media row. A
    race team's page with its cars' images sitting unused reads as text-only."""
    taken = _placed_srcs({"sections": sections}) | {
        x["src"] for x in (hero.get("image"), brand.get("logo")) if isinstance(x, dict) and x.get("src")}
    by_id = {c.id: c for c in cap.images if c.kind != "logo"}
    order = [i for i in [dirn.get("story_image"), *(dirn.get("gallery") or [])] if i in by_id]
    free = [by_id[i] for i in dict.fromkeys(order) if by_id[i].stored["src"] not in taken]

    def as_image(c: Any) -> dict[str, Any]:
        return {**c.stored, "alt": c.alt}

    out = []
    for section in sections:
        if isinstance(section, dict) and section.get("kind") == "story" and not section.get("image"):
            photo = next((c for c in free if c.kind == "photo"), None)
            if photo:
                free.remove(photo)
                section = {**section, "image": as_image(photo)}
        out.append(section)
    for i, section in enumerate(out):
        if isinstance(section, dict) and section.get("kind") == "media" and free:
            images = list(section.get("images") or [])
            room = MEDIA_MAX - len(images)
            out[i] = {**section, "images": images + [as_image(c) for c in free[:room]]}
            free = free[room:]
    return out


def run_proposal(rows: ProposalRows, row: dict[str, Any], asker: builder.Asker,
                 browser: Callable[[], AbstractContextManager[Any]] = media.browser, base: str | None = None) -> None:
    pid = str(row["id"])
    token = str(row["token"])
    url = row.get("input_url") or None
    links = [str(link) for link in row.get("input_links") or []]
    brief = row.get("input_brief") or ""
    concept_url = f"{base or render_base()}/p/{token}"

    def stage(text: str, status: str | None = None) -> None:
        log.info("proposal %s: %s", pid, text)
        rows.patch(pid, stage=text[:200], **({"status": status} if status else {}))

    try:
        lead = rows.lead(str(row["lead_id"]))
        name = str(lead.get("business_name") or "").strip()
        place = ", ".join(x for x in (lead.get("city"), lead.get("state")) if x)
        bucket = media.Bucket(rows.store, pid)
        with browser() as b:
            stage("capturing their pages", "capturing")
            cap = capture(b, bucket, url, links, progress=stage)
            rows.patch(pid, captured=cap.summary())
            if not any(s.ok for s in cap.sources) and not brief.strip():
                raise RuntimeError("none of the pages could be read and there is no brief")

            stage("setting the design direction", "building")
            dirn = builder.direction(asker, cap, brief, name)
            stage("sharpening low-res photos")
            cap = cut_logo(cap, dirn, bucket)
            cap, sharpened = sharpen_photos(cap, dirn, bucket)
            stage("building the concept and the proposal")
            pool = picked(cap, dirn)
            built = _pin_brand(builder.build(asker, pool, brief, name, dirn, url, links), dirn, pool)

            context = (f"Company: {name}{f' ({place})' if place else ''}.\nDesign direction: {dirn.get('summary', '')}\n"
                       f"Facts marked To confirm by design: {'; '.join(built.site.get('toConfirm') or []) or 'none'}")
            history: list[dict[str, Any]] = []
            best: tuple[float, builder.Built, reviewer.Shots, dict[str, Any]] | None = None
            for round_no in range(1, MAX_ROUNDS + 1):
                rows.patch(pid, site_content=built.site, proposal_content=built.proposal, status="reviewing",
                           stage=f"reviewing, round {round_no}")
                shots = reviewer.screenshot(b, concept_url)
                try:
                    checks = reviewer.qa(b, concept_url)
                except Exception as exc:  # a page that cannot be measured does not pass
                    log.warning("proposal %s: QA checks could not run", pid, exc_info=True)
                    checks = reviewer.qa_unavailable(f"{type(exc).__name__}: {exc}")
                result = reviewer.with_qa(reviewer.review(asker, shots, cap.current_tiles, context), checks)
                history.append(reviewer.history_entry(round_no, result))
                rows.patch(pid, rounds=round_no, review_score=result["score"], review_notes=reviewer.notes_text(result),
                           review_history=history)
                log.info("proposal %s: round %d scored %.1f", pid, round_no, result["score"])
                if best is None or result["score"] > best[0]:
                    best = (result["score"], built, shots, result)
                if result["score"] >= reviewer.PASS_SCORE or round_no == MAX_ROUNDS:
                    break
                stage(f"revising from the review, round {round_no + 1}", "building")
                try:
                    built = _pin_brand(builder.revise(asker, pool, brief, name, built, result, url, links), dirn, pool)
                except Exception:
                    log.exception("proposal %s: revision failed; keeping the best round", pid)
                    break

            assert best is not None
            score, final, shots, result = best
            concept: dict[str, Any] = {"desktop": None, "mobile": None}
            for slot, png in (("desktop", shots.desktop_view), ("mobile", shots.mobile_view)):
                enc = reviewer.first_screen(png)
                if enc:
                    concept[slot] = {**bucket.put(enc, f"concept-{slot}"), "alt": f"Concept for {name}, {slot}"}
            rows.patch(pid, site_content=final.site, proposal_content=final.proposal, review_score=score,
                       review_notes=reviewer.notes_text(result),
                       captured={**cap.summary(), "concept": concept, "direction": dirn,
                                 "playbook": playbook_record(cap, dirn, sharpened, result.get("qa"))},
                       status="ready", stage=f"ready, scored {score:.1f}/10", error=None)
            log.info("proposal %s ready: %.1f/10", pid, score)
    except Exception as exc:
        log.exception("proposal %s failed", pid)
        try:
            rows.patch(pid, status="failed", stage="failed", error=f"{type(exc).__name__}: {str(exc)[:400]}")
        except Exception:
            log.exception("proposal %s: could not record the failure", pid)


def process_one(store: Store, asker: builder.Asker | None = None, base: str | None = None) -> bool:
    """Claim and run one queued proposal. False when the queue was empty."""
    rows = ProposalRows(store)
    row = rows.claim()
    if row is None:
        return False
    run_proposal(rows, row, asker or builder.ClaudeAsker(), base=base)
    return True


def fail_orphaned(store: Store) -> None:
    """Rows a previous worker left mid-run are marked failed, so Max can build again."""
    try:
        store._req("PATCH", "proposals", params={"status": "in.(capturing,building,reviewing)"}, prefer="return=minimal",
                   json={"status": "failed", "stage": "failed", "error": "The worker restarted during the build. Build again.",
                         "updated_at": _now()})
    except Exception:
        log.warning("could not close orphaned proposals", exc_info=True)


def start_background(store_factory: Callable[[], Store], every_s: float = POLL_S) -> threading.Thread:
    store = store_factory()

    def loop() -> None:
        fail_orphaned(store)
        while True:
            try:
                busy = process_one(store)
            except Exception:
                log.exception("proposal queue poll failed")
                busy = False
            if not busy:
                time.sleep(every_s)

    t = threading.Thread(target=loop, name="proposals", daemon=True)
    t.start()
    log.info("proposal queue on: polling every %.0fs, reviewing at %s", every_s, render_base())
    return t
