"""Step 1 of the method: capture. Screenshots and text of the company's current site, plus every link
Max gave (social profiles, team pages, films), and the logo, colours and photos found on them.

Every image is copied into the proposal-assets bucket, so the concept never hotlinks and never
shows an image that wasn't on one of the company's own sources. Facts come only from page text
and the brief; nothing here guesses.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx

from leadgen.proposal import media

log = logging.getLogger(__name__)

DESKTOP = {"width": 1440, "height": 900}
MOBILE = {"width": 390, "height": 844}
TEXT_MAX = 9000
IMAGES_PER_PAGE = 8
LOGOS_PER_PAGE = 2
PER_PAGE = 11
IMAGES_MAX = 26
LOGOS_MAX = 4

# Runs in the page: the readable text, the large images, logo candidates and the colours the page
# actually paints (buttons, links, header), with how often each appears.
PAGE_JS = r"""
() => {
  const meta = (k) => document.querySelector(`meta[property="${k}"],meta[name="${k}"]`)?.content || "";
  const seen = new Set();
  const blocks = [];
  for (const el of document.querySelectorAll("h1,h2,h3,h4,p,li,dt,dd,td,blockquote,figcaption,a[href^='mailto:'],a[href^='tel:']")) {
    const t = (el.innerText || "").replace(/\s+/g, " ").trim();
    if (t.length < 3 || t.length > 600 || seen.has(t)) continue;
    seen.add(t);
    blocks.push((/^H[1-4]$/.test(el.tagName) ? "# " : "") + t);
  }
  const imgs = [];
  for (const img of document.images) {
    const r = img.getBoundingClientRect();
    const src = img.currentSrc || img.src;
    if (!src || src.startsWith("data:")) continue;
    // Lazy galleries show a thumbnail and keep the real file and its size in data attributes or srcset.
    let full = img.dataset.src || img.dataset.image || img.dataset.lazySrc || img.dataset.original || "";
    let w = img.naturalWidth, h = img.naturalHeight;
    const dim = /^(\d+)x(\d+)$/.exec(img.dataset.imageDimensions || "");
    if (dim && +dim[1] > w) { w = +dim[1]; h = +dim[2]; }
    let widest = 0;
    // Matched, not split on commas: image hosts put commas inside their URLs (w_300,c_fill).
    for (const m of (img.srcset || img.dataset.srcset || "").matchAll(/(\S+)\s+(\d+)w(?=\s*(?:,|$))/g)) {
      if (!/^(https?:|\/)/.test(m[1])) continue;
      if (+m[2] > widest) { widest = +m[2]; if (!full || +m[2] >= w) full = m[1]; }
    }
    // An image that has not loaded yet has no shape of its own: assume a 3:2 photo until it is fetched.
    if (widest > w) { h = img.naturalWidth ? Math.round(widest * img.naturalHeight / img.naturalWidth) : Math.round(widest * 2 / 3); w = widest; }
    imgs.push({ src, full, alt: img.alt || "", w, h, rw: Math.round(r.width), top: Math.round(r.top + scrollY),
      logo: /logo|brand/i.test(src + " " + img.alt + " " + img.className + " " + (img.id || "")) || !!img.closest("header,nav,[class*=logo]") });
  }
  // Photos painted as CSS backgrounds and video posters: no size known until fetched.
  const loose = new Set();
  for (const el of document.querySelectorAll("section,div,figure,header,a,li,span")) {
    const r = el.getBoundingClientRect();
    if (r.width < 400 || r.height < 200) continue;
    const m = /url\(["']?([^"')]+)["']?\)/.exec(getComputedStyle(el).backgroundImage || "");
    if (m && !m[1].startsWith("data:")) loose.add(m[1]);
    if (loose.size >= 12) break;
  }
  for (const v of document.querySelectorAll("video[poster]")) loose.add(v.poster);
  const icons = [...document.querySelectorAll("link[rel*='apple-touch-icon'],link[rel='icon']")].map((l) => l.href);
  const colors = {};
  const add = (c, n) => { if (c && !/rgba\(.*,\s*0\)$/.test(c) && c !== "transparent") colors[c] = (colors[c] || 0) + n; };
  for (const el of document.querySelectorAll("header,nav,button,a,[class*=btn],[class*=button],h1,h2")) {
    const s = getComputedStyle(el);
    add(s.backgroundColor, 3);
    add(s.color, 1);
  }
  return { title: document.title, description: meta("og:description") || meta("description"), ogTitle: meta("og:title"),
    ogImage: meta("og:image"), themeColor: meta("theme-color"), text: blocks.join("\n"), imgs, loose: [...loose], icons, colors };
}
"""


@dataclass
class Source:
    url: str
    kind: str  # "site" (their website) or "link" (a profile or reference page Max gave)
    ok: bool = False
    title: str = ""
    description: str = ""
    text: str = ""
    colors: list[str] = field(default_factory=list)
    error: str = ""


@dataclass
class Candidate:
    id: str
    url: str
    page: str
    alt: str
    kind: str  # "photo", "drawing" or "logo"
    raw: bytes
    stored: dict[str, Any]


@dataclass
class Capture:
    sources: list[Source] = field(default_factory=list)
    images: list[Candidate] = field(default_factory=list)
    palette: list[str] = field(default_factory=list)
    current: dict[str, Any] | None = None  # their site today: url + desktop/mobile first-screen shots
    current_tiles: list[Any] = field(default_factory=list)  # PIL tiles of their site for the reviewer

    def summary(self) -> dict[str, Any]:
        """What goes in the row's `captured` column (no bytes)."""
        return {
            "sources": [
                {"url": s.url, "kind": s.kind, "ok": s.ok, "title": s.title, "description": s.description[:300], "error": s.error,
                 "chars": len(s.text)}
                for s in self.sources
            ],
            "images": [{"id": c.id, "kind": c.kind, "page": c.page, "alt": c.alt, **c.stored} for c in self.images],
            "palette": self.palette,
            "current": self.current,
        }


def _rgb_to_hex(css: str) -> str | None:
    m = re.match(r"rgba?\((\d+),\s*(\d+),\s*(\d+)", css or "")
    if m:
        r, g, b = (int(x) for x in m.groups())
        return f"#{r:02x}{g:02x}{b:02x}"
    if re.fullmatch(r"#[0-9a-fA-F]{6}", css or ""):
        return css.lower()
    return None


def page_palette(colors: dict[str, int], theme: str = "") -> list[str]:
    """Saturated colours the page paints, most used first (greys, black and white dropped)."""
    ranked: dict[str, int] = {}
    for css, n in colors.items():
        h = _rgb_to_hex(css)
        if not h:
            continue
        r, g, b = int(h[1:3], 16), int(h[3:5], 16), int(h[5:7], 16)
        hi, lo = max(r, g, b), min(r, g, b)
        if hi < 40 or lo > 225 or (hi - lo) / max(hi, 1) < 0.28:
            continue
        ranked[h] = ranked.get(h, 0) + n
    if theme and (h := _rgb_to_hex(theme)) and h not in ranked:
        ranked[h] = 1
    return [h for h, _ in sorted(ranked.items(), key=lambda kv: -kv[1])]


def _same_site(a: str, b: str) -> bool:
    return urlparse(a).netloc.removeprefix("www.") == urlparse(b).netloc.removeprefix("www.")


def read_page(browser: Any, url: str, kind: str) -> tuple[Source, dict[str, Any] | None, dict[str, bytes]]:
    """Open one page; returns its Source, the raw page data, and (for their site) screenshots."""
    src = Source(url=url, kind=kind)
    shots: dict[str, bytes] = {}
    ctx = browser.new_context(viewport=DESKTOP, user_agent=media.UA, locale="en-US")
    try:
        page = ctx.new_page()
        page.goto(url, wait_until="domcontentloaded", timeout=45_000)
        try:
            page.wait_for_load_state("networkidle", timeout=10_000)
        except Exception:
            pass
        # Lazy images load as they scroll into view.
        page.evaluate("async () => { for (let y = 0; y < document.body.scrollHeight && y < 12000; y += 700) { scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } scrollTo(0, 0); }")
        data = page.evaluate(PAGE_JS)
        src.ok = True
        src.title = (data.get("ogTitle") or data.get("title") or "").strip()[:200]
        src.description = (data.get("description") or "").strip()[:600]
        src.text = (data.get("text") or "")[:TEXT_MAX]
        src.colors = page_palette(data.get("colors") or {}, data.get("themeColor") or "")
        if kind == "site":
            shots["desktop_view"] = page.screenshot(type="png")
            shots["desktop_full"] = page.screenshot(type="png", full_page=True)
            mob = browser.new_context(viewport=MOBILE, device_scale_factor=2, is_mobile=True, has_touch=True, user_agent=media.UA)
            try:
                mp = mob.new_page()
                mp.goto(url, wait_until="domcontentloaded", timeout=45_000)
                try:
                    mp.wait_for_load_state("networkidle", timeout=8_000)
                except Exception:
                    pass
                shots["mobile_view"] = mp.screenshot(type="png")
            finally:
                mob.close()
        return src, data, shots
    except Exception as exc:
        src.error = f"{type(exc).__name__}: {str(exc)[:160]}"
        log.warning("proposal capture: %s not read: %s", url, src.error)
        return src, None, shots
    finally:
        ctx.close()


def full_size(url: str) -> str:
    """The largest version a known image host will serve for this URL."""
    parts = urlparse(url)
    host = parts.hostname or ""
    if host == "squarespace-cdn.com" or host.endswith(".squarespace-cdn.com"):
        return parts._replace(query="format=2500w").geturl()
    return url


def _image_candidates(data: dict[str, Any], page_url: str) -> list[tuple[str, str, str]]:
    """(url, alt, kind) for the page's logo candidates and big photos, best first. A photo is judged
    by the size of its real file, not of the thumbnail the page happens to show."""
    out: list[tuple[str, str, str]] = []
    imgs = data.get("imgs") or []
    logos = [i for i in imgs if i.get("logo") and (i.get("w") or 0) >= 48]
    for i in logos[:LOGOS_PER_PAGE]:
        out.append((urljoin(page_url, i["src"]), i.get("alt", ""), "logo"))
    for icon in (data.get("icons") or [])[:1]:
        out.append((urljoin(page_url, icon), "", "logo"))
    og = data.get("ogImage")
    if og:
        out.append((full_size(urljoin(page_url, og)), data.get("ogTitle") or "", "photo"))
    big = [i for i in imgs if (i.get("w") or 0) >= 500 and (i.get("h") or 0) >= 300 and not i.get("logo")]
    big.sort(key=lambda i: (i.get("top", 0) > 3000, -(i.get("w") or 0)))
    for i in big[:IMAGES_PER_PAGE]:
        out.append((full_size(urljoin(page_url, i.get("full") or i["src"])), i.get("alt", ""), "photo"))
    for src in (data.get("loose") or [])[:3]:
        out.append((full_size(urljoin(page_url, src)), "", "photo"))
    return list(dict.fromkeys(out))


def interleave(per_page: list[tuple[str, list[tuple[str, str, str]]]]) -> list[tuple[str, str, str, str]]:
    """One candidate from each page in turn, so no single busy page uses up every slot."""
    out: list[tuple[str, str, str, str]] = []
    longest = max((len(c) for _, c in per_page), default=0)
    for i in range(longest):
        for page_url, cands in per_page:
            if i < len(cands):
                out.append((page_url, *cands[i]))
    return out


def capture(browser: Any, bucket: media.Bucket, url: str | None, links: list[str], progress: Any = None) -> Capture:
    cap = Capture()
    pages = ([(url, "site")] if url else []) + [(link, "link") for link in links if link != url]
    raw_pages: list[tuple[str, dict[str, Any]]] = []
    for page_url, kind in pages:
        if progress:
            progress(f"reading {urlparse(page_url).netloc}")
        src, data, shots = read_page(browser, page_url, kind)
        cap.sources.append(src)
        if data:
            raw_pages.append((page_url, data))
        if kind == "site" and shots:
            current: dict[str, Any] = {"url": page_url, "desktop": None, "mobile": None}
            for key, slot in (("desktop_view", "desktop"), ("mobile_view", "mobile")):
                if shots.get(key) and (enc := media.normalise(shots[key], max_edge=2600)):
                    current[slot] = {**bucket.put(enc, f"current-{slot}"), "alt": f"{src.title or page_url}, {slot}"}
            cap.current = current
            if shots.get("desktop_full"):
                cap.current_tiles = media.tiles(shots["desktop_full"], 1100, 3, width=1100)
            # Up to three more pages of their own site, for text: about, services, contact.
            for extra in _internal_links(browser, page_url)[:3]:
                more, more_data, _ = read_page(browser, extra, "site-page")
                cap.sources.append(more)
                if more_data:
                    raw_pages.append((extra, more_data))

    if progress:
        progress("saving logo, colours and photos")
    seen: set[str] = set()
    palette: list[str] = []
    with httpx.Client() as client:
        for page_url, img_url, alt, kind in interleave([(p, _image_candidates(d, p)[:PER_PAGE]) for p, d in raw_pages]):
            if img_url in seen or len(cap.images) >= IMAGES_MAX:
                continue
            if kind == "logo" and sum(c.kind == "logo" for c in cap.images) >= LOGOS_MAX:
                continue
            seen.add(img_url)
            raw = media.fetch_bytes(client, img_url)
            if raw and kind == "photo" and media.is_drawing(raw):
                kind = "drawing"  # shown on offers and in media, never full-bleed behind the hero type
            enc = media.normalise(raw, keep_alpha=kind == "logo") if raw else None
            if not enc or min(enc.width, enc.height) < (48 if kind == "logo" else 280):
                continue
            panels = _panels(bucket, raw, IMAGES_MAX - len(cap.images)) if kind == "photo" else []
            if panels:
                # A collage: its photos go in one by one, and the collage itself is never stored.
                for panel_raw, panel_stored in panels:
                    cid = f"img-{len(cap.images) + 1}"
                    cap.images.append(Candidate(cid, img_url, page_url, (alt or "Photo from a collage")[:200], "photo", panel_raw, panel_stored))
                continue
            try:
                stored = bucket.put(enc, kind)
            except Exception as exc:
                log.warning("proposal capture: image not stored: %s", exc)
                continue
            cid = f"img-{len(cap.images) + 1}"
            cap.images.append(Candidate(cid, img_url, page_url, alt[:200], kind, raw, stored))
            if kind == "logo":
                palette.extend(media.dominant_colors(raw))
    for s in cap.sources:
        palette.extend(s.colors[:4] if s.kind != "link" else [])
    cap.palette = list(dict.fromkeys(palette))[:10]
    return cap


def _panels(bucket: media.Bucket, raw: bytes, room: int) -> list[tuple[bytes, dict[str, Any]]]:
    """The photos cut out of a collage, stored. Empty (and nothing stored) when it was not a collage."""
    out: list[tuple[bytes, dict[str, Any]]] = []
    cut = media.split_panels(raw)
    if len(cut) < 2:
        return out
    for panel in cut[: max(room, 0)]:
        enc = media.normalise(panel)
        if not enc:
            continue
        try:
            out.append((panel, bucket.put(enc, "photo")))
        except Exception as exc:
            log.warning("proposal capture: collage photo not stored: %s", exc)
    return out


def _internal_links(browser: Any, url: str) -> list[str]:
    """Same-site links whose words say about / services / contact / schedule, in page order."""
    ctx = browser.new_context(viewport=DESKTOP, user_agent=media.UA)
    try:
        page = ctx.new_page()
        page.goto(url, wait_until="domcontentloaded", timeout=30_000)
        hrefs = page.evaluate(
            "() => [...document.querySelectorAll('a[href]')].map(a => [a.href, (a.innerText||'').trim().toLowerCase()])"
        )
    except Exception:
        return []
    finally:
        ctx.close()
    want = ("about", "service", "contact", "schedule", "program", "team", "racing", "arrive", "rental", "shop")
    out: list[str] = []
    for href, label in hrefs:
        clean = href.split("#")[0]
        if not clean.startswith("http") or not _same_site(clean, url) or clean.rstrip("/") == url.rstrip("/"):
            continue
        if any(w in (label + " " + clean.lower()) for w in want) and clean not in out:
            out.append(clean)
    return out
