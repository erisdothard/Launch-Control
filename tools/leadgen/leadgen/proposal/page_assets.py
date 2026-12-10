"""Files for the written page: the self-hosted type families it may use, and the uploads of the page and
its fonts to the proposal-assets bucket, in the proposal's own folder.

Fonts: OFL woff2 files bundled in assets/fonts/site/ with their licences (none of the AI-default faces
the site rules ban, and none of Launch Control's own). Each one sits at a fixed path under the
proposal's folder (<id>/fonts/<file>), so Claude can be told every URL before it picks, and only the
files the page actually names are uploaded.

The page itself is stored as <id>/site/index-<random>.html with the type text/plain, so the storage
host never renders it; the CRM serves it as HTML, sandboxed (crm/src/app/p/[token]/site/route.ts).
"""

from __future__ import annotations

import logging
import secrets
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol

from leadgen.proposal import media
from leadgen.store import StoreError

log = logging.getLogger(__name__)

FONT_DIR = Path(__file__).resolve().parents[2] / "assets" / "fonts" / "site"
HTML_TYPE = "text/plain"  # never text/html on the storage host: the CRM is the only place it renders
FONT_TYPE = "font/woff2"


@dataclass(frozen=True)
class FontFile:
    file: str
    weight: str  # "400" or a variable range "100 900"


@dataclass(frozen=True)
class Family:
    name: str
    kind: str  # what it suits, for the writer
    files: tuple[FontFile, ...]


FAMILIES: tuple[Family, ...] = (
    Family("Public Sans", "plain, sturdy sans; body text for most trades", (FontFile("public-sans-v1.woff2", "100 900"),)),
    Family("Archivo", "grotesque sans with wide and heavy weights; makers, equipment, automotive",
           (FontFile("archivo-v1.woff2", "100 900"),)),
    Family("Work Sans", "friendly grotesque sans; services, consumer brands", (FontFile("work-sans-v1.woff2", "100 900"),)),
    Family("Libre Franklin", "classic American gothic sans; heritage trades, newspapers, signage",
           (FontFile("libre-franklin-v1.woff2", "100 900"),)),
    Family("Barlow Condensed", "condensed sans for headlines; racing, trucks, powersports",
           (FontFile("barlow-condensed-600-v1.woff2", "600"), FontFile("barlow-condensed-700-v1.woff2", "700"))),
    Family("Saira Condensed", "squared condensed sans for headlines; motorsport, machines",
           (FontFile("saira-condensed-600-v1.woff2", "600"), FontFile("saira-condensed-700-v1.woff2", "700"))),
    Family("Big Shoulders Display", "tall industrial display sans for headlines; signage, heavy industry",
           (FontFile("big-shoulders-display-v1.woff2", "100 900"),)),
    Family("Bitter", "slab serif; workshops, restoration, farm and construction", (FontFile("bitter-v1.woff2", "100 900"),)),
    Family("Zilla Slab", "slab serif with character; signs, garages, print", (FontFile("zilla-slab-500-v1.woff2", "500"),
                                                                            FontFile("zilla-slab-700-v1.woff2", "700"))),
    Family("Source Serif 4", "text serif; premium, heritage, professional practices", (FontFile("source-serif-4-v1.woff2", "200 900"),)),
    Family("Alegreya", "literary serif; collectors, galleries, old firms", (FontFile("alegreya-v1.woff2", "400 900"),)),
    Family("Cinzel", "inscriptional capitals for headlines only; marks lettered in Trajan-style capitals",
           (FontFile("cinzel-v1.woff2", "400 900"),)),
)


class Files(Protocol):
    """Where the page step stores files. public_url is known before upload (fonts are told up front)."""

    def public_url(self, name: str) -> str: ...

    def put(self, name: str, data: bytes, content_type: str) -> str: ...


class BucketFiles:
    """The proposal-assets bucket, under one proposal's folder (the same bucket and folder as its images)."""

    def __init__(self, bucket: media.Bucket) -> None:
        self.base = bucket.base
        self.headers = bucket.headers
        self.client = bucket.client
        self.folder = bucket.folder

    def path(self, name: str) -> str:
        return f"{self.folder}/{name}"

    def public_url(self, name: str) -> str:
        return f"{self.base}/storage/v1/object/public/{media.BUCKET}/{self.path(name)}"

    def put(self, name: str, data: bytes, content_type: str) -> str:
        resp = self.client.post(
            f"{self.base}/storage/v1/object/{media.BUCKET}/{self.path(name)}",
            headers={**self.headers, "Content-Type": content_type, "x-upsert": "true"},
            content=data,
            timeout=60,
        )
        if resp.status_code >= 400:
            raise StoreError(f"storage upload {name} -> {resp.status_code}: {resp.text[:200]}")
        return self.path(name)


def font_url(files: Files, font: FontFile) -> str:
    return files.public_url(f"fonts/{font.file}")


def font_menu(files: Files) -> str:
    """The families the writer may use, each with ready @font-face rules pointing at its stored files."""
    lines = []
    for fam in FAMILIES:
        faces = " ".join(
            f"@font-face{{font-family:'{fam.name}';src:url('{font_url(files, f)}') format('woff2');"
            f"font-weight:{f.weight};font-style:normal;font-display:swap}}"
            for f in fam.files)
        lines.append(f"- {fam.name}: {fam.kind}.\n  {faces}")
    return "\n".join(lines)


def font_urls(files: Files) -> dict[str, FontFile]:
    return {font_url(files, f): f for fam in FAMILIES for f in fam.files}


class FontUploader:
    """Uploads each bundled font the page names, once per run."""

    def __init__(self, files: Files) -> None:
        self.files = files
        self.done: set[str] = set()

    def upload_used(self, html: str) -> int:
        count = 0
        for url, font in font_urls(self.files).items():
            if url in html and font.file not in self.done:
                self.files.put(f"fonts/{font.file}", (FONT_DIR / font.file).read_bytes(), FONT_TYPE)
                self.done.add(font.file)
                count += 1
        return count


def store_page(files: Files, html: str) -> str:
    """The page stored under a new name (never overwritten in place); returns its storage path."""
    return files.put(f"site/index-{secrets.token_urlsafe(9)}.html", html.encode("utf-8"), HTML_TYPE)


def describe_images(images: list[Any]) -> str:
    """Each image the page may place: id, kind, real pixel size and the one URL it may be loaded from."""
    out = []
    for c in images:
        w, h = int(c.stored.get("width") or 0), int(c.stored.get("height") or 0)
        out.append(f"- {c.id}: {c.kind}, file {w}x{h}px (widest sharp placement: {w}px on desktop, {w // 2}px CSS on a phone), "
                   f"alt: {c.alt or '-'}\n  URL: {c.stored['src']}")
    return "\n".join(out) or "none"
