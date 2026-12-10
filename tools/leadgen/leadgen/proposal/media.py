"""Images for a Build proposal: the headless browser, image normalising, colours, and the storage bucket.

Browser: Playwright's Chromium. On Railway it is the build the gosom base image ships in /opt/browsers
(Dockerfile.worker sets PLAYWRIGHT_BROWSERS_PATH; pyproject pins the matching Playwright). On a Mac,
PROPOSAL_BROWSER_CHANNEL=chrome uses the installed Chrome instead.

Storage: the public `proposal-assets` bucket (migration 20261208000007), one folder per proposal, random
file names. Only the service role writes it.
"""

from __future__ import annotations

import base64
import io
import ipaddress
import logging
import os
import secrets
import socket
import subprocess
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlparse

import httpx
from PIL import Image, ImageOps

from leadgen.store import Store, StoreError

log = logging.getLogger(__name__)

BUCKET = "proposal-assets"
MAX_EDGE = 2000
UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"


@contextmanager
def browser() -> Iterator[Any]:
    """A headless Chromium for one proposal run; closed on exit."""
    from playwright.sync_api import sync_playwright

    channel = os.environ.get("PROPOSAL_BROWSER_CHANNEL") or None
    with sync_playwright() as p:
        b = p.chromium.launch(channel=channel, headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        try:
            yield b
        finally:
            b.close()


@dataclass(frozen=True)
class Encoded:
    data: bytes
    content_type: str
    width: int
    height: int


BG_TOLERANCE = 28


def clear_flat_background(img: Image.Image) -> Image.Image | None:
    """A logo saved as a JPEG on a flat colour (a dark square on our dark ground) with that colour made
    transparent, softly at the edges. None when the border isn't one flat colour, so photos and
    busy marks are left alone."""
    rgb = img.convert("RGB")
    w, h = rgb.size
    if w < 8 or h < 8:
        return None
    px = rgb.load()
    border = [px[x, y] for x in range(w) for y in (0, h - 1)] + [px[x, y] for y in range(h) for x in (0, w - 1)]
    mean = tuple(sum(c[i] for c in border) / len(border) for i in range(3))
    off = sum(1 for c in border if max(abs(c[i] - mean[i]) for i in range(3)) > BG_TOLERANCE)
    # Only a dark flat ground is cleared: on our near-black page it shows as a box, while a logo on
    # white keeps its white tile (cleared, its dark lettering would vanish on our ground).
    if off > len(border) * 0.03 or max(mean) > 60:
        return None
    rgba = rgb.convert("RGBA")
    data = []
    for r, g, b, _ in rgba.get_flattened_data():
        d = max(abs(r - mean[0]), abs(g - mean[1]), abs(b - mean[2]))
        data.append((r, g, b, 0 if d <= BG_TOLERANCE else min(255, int((d - BG_TOLERANCE) * 8))))
    rgba.putdata(data)
    return rgba


def normalise(raw: bytes, max_edge: int = MAX_EDGE, keep_alpha: bool = False) -> Encoded | None:
    """Decode any image Pillow reads, fix orientation, shrink to max_edge, re-encode (PNG when it has
    transparency and keep_alpha, else JPEG). None when it isn't an image."""
    try:
        img = Image.open(io.BytesIO(raw))
        img.load()
    except Exception:
        return None
    img = ImageOps.exif_transpose(img)
    img.thumbnail((max_edge, max_edge))
    out = io.BytesIO()
    has_alpha = img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info)
    if keep_alpha and not has_alpha:
        try:
            cleared = clear_flat_background(img)
        except Exception:  # an odd image keeps its ground rather than failing the whole run
            log.warning("proposal media: could not clear a logo background", exc_info=True)
            cleared = None
        if cleared is not None:
            img, has_alpha = cleared, True
    if keep_alpha and has_alpha:
        img.convert("RGBA").save(out, "PNG", optimize=True)
        return Encoded(out.getvalue(), "image/png", img.width, img.height)
    rgb = img.convert("RGBA")
    flat = Image.new("RGB", rgb.size, (255, 255, 255))
    flat.paste(rgb, mask=rgb.split()[3])
    flat.save(out, "JPEG", quality=85, optimize=True, progressive=True)
    return Encoded(out.getvalue(), "image/jpeg", img.width, img.height)


def thumbnail_b64(raw: bytes, edge: int = 512) -> str | None:
    """A small JPEG, base64, for showing an image to Claude."""
    enc = normalise(raw, max_edge=edge)
    return base64.b64encode(enc.data).decode() if enc else None


def jpeg_b64(img: Image.Image, quality: int = 80) -> str:
    out = io.BytesIO()
    img.convert("RGB").save(out, "JPEG", quality=quality)
    return base64.b64encode(out.getvalue()).decode()


def tiles(png: bytes, tile_h: int, max_tiles: int, width: int | None = None) -> list[Image.Image]:
    """Cut a full-page screenshot into screen-sized pieces from the top (and scale to width)."""
    img = Image.open(io.BytesIO(png)).convert("RGB")
    if width and img.width != width:
        scale = width / img.width
        img = img.resize((width, round(img.height * scale)))
        tile_h = round(tile_h * scale)
    out = []
    for top in range(0, img.height, tile_h):
        if len(out) >= max_tiles:
            break
        out.append(img.crop((0, top, img.width, min(img.height, top + tile_h))))
    return out


GUTTER_TOLERANCE = 20  # how far a gutter pixel may sit from the gutter's own colour, per channel
GUTTER_SHARE = 0.985  # share of a row or column that must match for it to count as gutter
FLAT_SHARE = 0.35  # a panel this much one colour is a logo or a graphic, not a photo
PANEL_MIN = 280


def _gutter_lines(px: Any, start: int, stop: int, lo: int, hi: int, rows: bool) -> list[bool]:
    """For each row (or column) in [start, stop), whether it is one flat colour across [lo, hi)."""
    out: list[bool] = []
    span = hi - lo
    for a in range(start, stop):
        line = [px[b, a] if rows else px[a, b] for b in range(lo, hi)]
        ref = sorted(line)[span // 2]
        same = sum(1 for c in line if max(abs(c[0] - ref[0]), abs(c[1] - ref[1]), abs(c[2] - ref[2])) <= GUTTER_TOLERANCE)
        out.append(same >= GUTTER_SHARE * span)
    return out


def _bands(flags: list[bool], offset: int, min_len: int) -> list[tuple[int, int]]:
    """Runs of non-gutter lines at least min_len long, as (start, stop) in image coordinates."""
    out: list[tuple[int, int]] = []
    start: int | None = None
    for i, gutter in enumerate([*flags, True]):
        if not gutter and start is None:
            start = i
        elif gutter and start is not None:
            if i - start >= min_len:
                out.append((offset + start, offset + i))
            start = None
    return out


def _is_flat(img: Image.Image) -> bool:
    small = img.copy()
    small.thumbnail((64, 64))
    counts: dict[tuple[int, int, int], int] = {}
    for r, g, b in small.get_flattened_data():
        key = (r >> 4, g >> 4, b >> 4)
        counts[key] = counts.get(key, 0) + 1
    total = sum(counts.values())
    return bool(total) and max(counts.values()) / total >= FLAT_SHARE


SPLIT_MAX_PIXELS = 40_000_000
SEAM_STEP = 26  # a jump this big between neighbouring pixels, on most of a line, is where two photos meet
SEAM_SHARE = 0.75  # measured: a real join 0.83, the strongest line inside single photos 0.62


def _far(a: tuple[int, int, int], b: tuple[int, int, int], by: int) -> bool:
    return max(abs(a[0] - b[0]), abs(a[1] - b[1]), abs(a[2] - b[2])) > by


def _seam(px: Any, box: tuple[int, int, int, int], need: int, vertical: bool) -> int | None:
    """Where two photos that touch with no gutter meet inside box: the line most of whose pixels jump
    from their neighbour across it. None when there is no such line with a full panel either side."""
    left, top, right, bottom = box
    lo, hi = (left, right) if vertical else (top, bottom)
    a0, a1 = (top, bottom) if vertical else (left, right)
    best: tuple[float, int] | None = None
    for cut in range(lo + need, hi - need):
        jumps = sum(1 for a in range(a0, a1)
                    if _far(px[cut - 1, a] if vertical else px[a, cut - 1], px[cut + 1, a] if vertical else px[a, cut + 1], SEAM_STEP))
        share = jumps / (a1 - a0)
        if share >= SEAM_SHARE and (best is None or share > best[0]):
            best = (share, cut)
    return best[1] if best else None


def _cut_at_seams(px: Any, box: tuple[int, int, int, int], need: int, depth: int = 0) -> list[tuple[int, int, int, int]]:
    if depth >= 3:
        return [box]
    left, top, right, bottom = box
    for vertical in (True, False):
        cut = _seam(px, box, need, vertical)
        if cut is not None:
            halves = [(left, top, cut, bottom), (cut, top, right, bottom)] if vertical else [(left, top, right, cut), (left, cut, right, bottom)]
            return [b for half in halves for b in _cut_at_seams(px, half, need, depth + 1)]
    return [box]


def split_panels(raw: bytes, min_side: int = PANEL_MIN) -> list[bytes]:
    """The separate photos inside a collage (several pictures laid out on one flat ground), as JPEG
    bytes, largest first. Empty when the image is a single picture. Logo and text panels are left out.

    Only an image with a flat frame along one of its edges is treated as a collage: a dark shirt or a
    clear sky can run flat across a single photo, but it does not also run along the picture's edge."""
    try:
        opened = Image.open(io.BytesIO(raw))
        if opened.width * opened.height > SPLIT_MAX_PIXELS:  # checked before decoding
            return []
        full = opened.convert("RGB")
    except Exception:
        return []
    work = ImageOps.contain(full, (480, 480)) if max(full.size) > 480 else full
    if min(work.size) < 16:
        return []
    scale = full.width / work.width
    px = work.load()
    need = max(8, int(min_side / scale))
    rows = _gutter_lines(px, 0, work.height, 0, work.width, rows=True)
    cols = _gutter_lines(px, 0, work.width, 0, work.height, rows=False)
    mid_x, mid_y = work.width // 2, work.height // 2
    edges = [(all(rows[:2]), px[mid_x, 0]), (all(rows[-2:]), px[mid_x, work.height - 1]),
             (all(cols[:2]), px[0, mid_y]), (all(cols[-2:]), px[work.width - 1, mid_y])]
    ground = next((colour for flat, colour in edges if flat), None)
    if ground is None:
        return []
    # Only lines in the frame's own colour separate panels.
    rows = [g and not _far(px[work.width // 2, y], ground, GUTTER_TOLERANCE) for y, g in enumerate(rows)]
    boxes: list[tuple[int, int, int, int]] = []
    for top, bottom in _bands(rows, 0, need):
        band_cols = _gutter_lines(px, 0, work.width, top, bottom, rows=False)
        band_cols = [g and not _far(px[x, (top + bottom) // 2], ground, GUTTER_TOLERANCE) for x, g in enumerate(band_cols)]
        for left, right in _bands(band_cols, 0, need):
            boxes.extend(_cut_at_seams(px, (left, top, right, bottom), need))
    whole = len(boxes) == 1 and (boxes[0][2] - boxes[0][0]) * (boxes[0][3] - boxes[0][1]) >= 0.8 * work.width * work.height
    if not boxes or whole:
        return []
    panels: list[Image.Image] = []
    for left, top, right, bottom in boxes:
        # One work pixel in from each edge, so no sliver of gutter or of the next photo comes along.
        crop = full.crop((round((left + 1) * scale), round((top + 1) * scale), round((right - 1) * scale), round((bottom - 1) * scale)))
        if min(crop.size) >= min_side and not _is_flat(crop):
            panels.append(crop)
    panels.sort(key=lambda im: -(im.width * im.height))
    out: list[bytes] = []
    for panel in panels:
        buf = io.BytesIO()
        panel.save(buf, "JPEG", quality=92)
        out.append(buf.getvalue())
    return out


DRAWING_WHITE = 0.3


def is_drawing(raw: bytes) -> bool:
    """A drawing or graphic on a white ground (a livery side view), not a photograph: a third or more of
    it is pure white. Measured on real captures: drawings 0.44-0.63, photos 0.02 or less."""
    try:
        rgba = Image.open(io.BytesIO(raw)).convert("RGBA")
    except Exception:
        return False
    # A transparent ground counts as white: livery drawings are often PNGs cut out of their page.
    img = Image.new("RGB", rgba.size, (255, 255, 255))
    img.paste(rgba, mask=rgba.split()[3])
    img.thumbnail((96, 96))
    px = list(img.get_flattened_data())
    return bool(px) and sum(1 for p in px if min(p) >= 235) / len(px) >= DRAWING_WHITE


def _saturation(rgb: tuple[int, int, int]) -> float:
    hi, lo = max(rgb), min(rgb)
    return 0.0 if hi == 0 else (hi - lo) / hi


def dominant_colors(raw: bytes, count: int = 4) -> list[str]:
    """The image's most common colours that aren't near-white, near-black or grey, most common first."""
    try:
        img = Image.open(io.BytesIO(raw)).convert("RGBA")
    except Exception:
        return []
    img.thumbnail((160, 160))
    flat = Image.new("RGB", img.size, (255, 255, 255))
    flat.paste(img, mask=img.split()[3])
    pal = flat.quantize(colors=12, method=Image.Quantize.MEDIANCUT)
    palette = pal.getpalette() or []
    counts = sorted(pal.getcolors() or [], reverse=True)
    out: list[str] = []
    for _, idx in counts:
        rgb = tuple(palette[idx * 3 : idx * 3 + 3])
        if len(rgb) != 3:
            continue
        r, g, b = rgb
        bright = max(rgb)
        if _saturation(rgb) < 0.28 or bright < 40 or min(rgb) > 225:
            continue
        hexed = f"#{r:02x}{g:02x}{b:02x}"
        if hexed not in out:
            out.append(hexed)
        if len(out) >= count:
            break
    return out


def public_url(url: str) -> bool:
    """True for an http(s) URL whose host resolves only to public addresses. Image URLs come from
    pages we don't control, so the worker never fetches its own network, loopback or metadata hosts."""
    parts = urlparse(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return False
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80), proto=socket.IPPROTO_TCP)
    except OSError:
        return False
    return bool(infos) and all(ipaddress.ip_address(info[4][0].split("%")[0]).is_global for info in infos)


FETCH_REDIRECTS = 4


def fetch_bytes(client: httpx.Client, url: str, max_bytes: int = 15_000_000) -> bytes | None:
    """The bytes at url, or None. Every hop is checked with public_url, and the download stops at max_bytes."""
    for _ in range(FETCH_REDIRECTS + 1):
        if not public_url(url):
            log.warning("proposal media: not fetched, not a public address: %s", urlparse(url).hostname)
            return None
        try:
            with client.stream("GET", url, headers={"User-Agent": UA}, follow_redirects=False, timeout=20) as r:
                if r.is_redirect and r.headers.get("location"):
                    url = urljoin(url, r.headers["location"])
                    continue
                if r.status_code >= 400:
                    return None
                chunks: list[bytes] = []
                size = 0
                for chunk in r.iter_bytes():
                    size += len(chunk)
                    if size > max_bytes:
                        return None
                    chunks.append(chunk)
                return b"".join(chunks)
        except httpx.HTTPError:
            return None
    return None


class Bucket:
    """Uploads to the proposal-assets bucket under one proposal's folder; returns public URLs."""

    def __init__(self, store: Store, proposal_id: str) -> None:
        self.base = store.base.removesuffix("/rest/v1")
        self.headers = {k: v for k, v in store.headers.items() if k != "Content-Type"}
        self.client = store.client
        self.folder = proposal_id

    def put(self, enc: Encoded, stem: str) -> dict[str, Any]:
        ext = "png" if enc.content_type == "image/png" else "jpg"
        name = f"{self.folder}/{stem}-{secrets.token_urlsafe(9)}.{ext}"
        resp = self.client.post(
            f"{self.base}/storage/v1/object/{BUCKET}/{name}",
            headers={**self.headers, "Content-Type": enc.content_type, "x-upsert": "true"},
            content=enc.data,
            timeout=60,
        )
        if resp.status_code >= 400:
            raise StoreError(f"storage upload {stem} -> {resp.status_code}: {resp.text[:200]}")
        return {"src": f"{self.base}/storage/v1/object/public/{BUCKET}/{name}", "width": enc.width, "height": enc.height}


# --- Sharpening (playbook step 6: never a blurry photo) ------------------------------------------------

SHARPEN_TIMEOUT_S = 150.0


def sharpen_bin() -> str | None:
    """The upscaler to run on a low-res photo: PROPOSAL_SHARPEN_BIN, or ~/.claude/bin/sharpen on a Mac
    that has it. None where neither exists (the worker's container), and the size rule alone applies."""
    given = os.environ.get("PROPOSAL_SHARPEN_BIN")
    if given:
        return given if Path(given).is_file() else None
    local = Path.home() / ".claude" / "bin" / "sharpen"
    return str(local) if local.is_file() else None


def sharpen(raw: bytes, binary: str, max_width: int = 2400) -> bytes | None:
    """The photo upscaled by the sharpen tool (`sharpen <image> <outdir> <maxwidth>` prints the new
    file's path), or None when the tool fails. The original is never changed."""
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / "photo.png"
        try:
            Image.open(io.BytesIO(raw)).convert("RGB").save(src)
            done = subprocess.run([binary, str(src), tmp, str(max_width)], capture_output=True, text=True,
                                  timeout=SHARPEN_TIMEOUT_S, check=False)
            out = Path(done.stdout.strip().splitlines()[-1]) if done.returncode == 0 and done.stdout.strip() else None
            # Resolved on both sides: macOS hands out /var/... and tools print /private/var/...
            if out is None or not out.is_file() or out.resolve().parent != Path(tmp).resolve():
                log.warning("sharpen: no usable output (exit %s)", done.returncode)
                return None
            return out.read_bytes()
        except (OSError, ValueError, subprocess.SubprocessError):
            return None
