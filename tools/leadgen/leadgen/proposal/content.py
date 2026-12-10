"""The shapes a Build proposal row holds, mirroring crm/src/lib/proposals/schema.ts (zod) limit for limit.

The CRM validates again before rendering; these models make sure the worker never writes a row the
CRM would refuse. Both suites read crm/src/lib/proposals/fixtures/*.json so the two can't drift.
"""

from __future__ import annotations

import re
from typing import Annotated, Literal
from urllib.parse import urlparse

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, StringConstraints, model_validator


def _text(max_len: int) -> type[str]:
    return Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=max_len)]  # type: ignore[return-value]


def _opt(max_len: int) -> type[str]:
    return Annotated[str, StringConstraints(strip_whitespace=True, max_length=max_len)]  # type: ignore[return-value]


Hex = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
Slug = Annotated[str, StringConstraints(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")]


def is_http_url(v: str) -> bool:
    if len(v) > 1000 or not re.match(r"^https?://", v, re.I):
        return False
    try:
        return bool(urlparse(v).netloc)
    except ValueError:
        return False


class _M(BaseModel):
    model_config = ConfigDict(extra="ignore")


def _check_url(v: str) -> str:
    v = v.strip()
    if not is_http_url(v):
        raise ValueError("an http(s) link")
    return v


Url = Annotated[str, AfterValidator(_check_url)]


class Image(_M):
    src: Url
    width: int = Field(ge=16, le=8000)
    height: int = Field(ge=16, le=20000)
    alt: _opt(200) = ""  # type: ignore[valid-type]


class Cta(_M):
    label: _text(40)  # type: ignore[valid-type]
    path: Slug | None = None


class Item(_M):
    title: _text(80)  # type: ignore[valid-type]
    body: _opt(500) = ""  # type: ignore[valid-type]
    points: list[_text(200)] = Field(default_factory=list, max_length=8)  # type: ignore[valid-type]
    meta: _opt(80) = ""  # type: ignore[valid-type]
    confirm: bool = False
    cta: Cta | None = None
    image: Image | None = None


class Offers(_M):
    kind: Literal["offers"]
    id: Slug
    title: _text(80)  # type: ignore[valid-type]
    intro: _opt(500) = ""  # type: ignore[valid-type]
    items: list[Item] = Field(min_length=1, max_length=6)


class Highlight(_M):
    text: _text(200)  # type: ignore[valid-type]
    confirm: bool = False


class Story(_M):
    kind: Literal["story"]
    id: Slug
    title: _text(80)  # type: ignore[valid-type]
    body: _text(1400)  # type: ignore[valid-type]
    highlights: list[Highlight] = Field(default_factory=list, max_length=10)
    image: Image | None = None


class Event(_M):
    date: _text(40)  # type: ignore[valid-type]
    venue: _text(100)  # type: ignore[valid-type]
    place: _opt(80) = ""  # type: ignore[valid-type]
    note: _opt(120) = ""  # type: ignore[valid-type]
    confirm: bool = False


class Group(_M):
    label: _text(60)  # type: ignore[valid-type]
    note: _opt(300) = ""  # type: ignore[valid-type]
    events: list[Event] = Field(min_length=1, max_length=24)


class Schedule(_M):
    kind: Literal["schedule"]
    id: Slug
    title: _text(80)  # type: ignore[valid-type]
    intro: _opt(500) = ""  # type: ignore[valid-type]
    groups: list[Group] = Field(min_length=1, max_length=4)
    footnote: _opt(500) = ""  # type: ignore[valid-type]


class MediaLink(_M):
    label: _text(80)  # type: ignore[valid-type]
    href: Url
    kind: Literal["video", "social", "article"] = "article"


class Media(_M):
    kind: Literal["media"]
    id: Slug
    title: _text(80)  # type: ignore[valid-type]
    intro: _opt(500) = ""  # type: ignore[valid-type]
    images: list[Image] = Field(default_factory=list, max_length=6)
    links: list[MediaLink] = Field(default_factory=list, max_length=8)


Section = Annotated[Offers | Story | Schedule | Media, Field(discriminator="kind")]


class Colors(_M):
    primary: Hex
    secondary: Hex | None = None
    tertiary: Hex | None = None


class Brand(_M):
    name: _text(80)  # type: ignore[valid-type]
    logo: Image | None = None
    colors: Colors
    location: _opt(120) = ""  # type: ignore[valid-type]


class Direction(_M):
    summary: _text(600)  # type: ignore[valid-type]


class Design(_M):
    """How this company's site looks: its own, never ours (crm conceptTheme.ts reads these)."""

    # A row from before the look was chosen per company had its colours picked for a dark ground.
    ground: Literal["dark", "light"] = "dark"
    type: Literal["modern", "condensed", "slab", "serif"] = "modern"
    shape: Literal["square", "soft", "round"] = "soft"
    hero: Literal["photo", "split", "type"] = "photo"
    headings: Literal["normal", "upper"] = "normal"


class SecondaryCta(_M):
    label: _text(40)  # type: ignore[valid-type]
    section: Slug


class Hero(_M):
    eyebrow: list[_text(40)] = Field(default_factory=list, max_length=3)  # type: ignore[valid-type]
    title: _text(90)  # type: ignore[valid-type]
    body: _text(360)  # type: ignore[valid-type]
    image: Image | None = None
    primaryCta: Cta
    secondaryCta: SecondaryCta | None = None


class InquiryField(_M):
    id: Slug
    label: _text(60)  # type: ignore[valid-type]
    kind: Literal["text", "email", "tel", "select", "textarea"]
    options: list[_text(60)] = Field(default_factory=list, max_length=10)  # type: ignore[valid-type]
    required: bool = False


class InquiryPath(_M):
    id: Slug
    label: _text(40)  # type: ignore[valid-type]
    intro: _opt(240) = ""  # type: ignore[valid-type]
    fields: list[InquiryField] = Field(default_factory=list, max_length=7)


class Reply(_M):
    subject: _text(120)  # type: ignore[valid-type]
    body: _text(1200)  # type: ignore[valid-type]


class Booking(_M):
    title: _text(80)  # type: ignore[valid-type]
    body: _opt(300) = ""  # type: ignore[valid-type]
    visitTypes: list[_text(40)] = Field(min_length=1, max_length=4)  # type: ignore[valid-type]


class Inquiry(_M):
    title: _text(80)  # type: ignore[valid-type]
    body: _opt(400) = ""  # type: ignore[valid-type]
    paths: list[InquiryPath] = Field(min_length=1, max_length=4)
    reply: Reply
    booking: Booking


class ContactLink(_M):
    label: _text(40)  # type: ignore[valid-type]
    href: Url


class Contact(_M):
    email: _opt(120) = ""  # type: ignore[valid-type]
    phone: _opt(40) = ""  # type: ignore[valid-type]
    links: list[ContactLink] = Field(default_factory=list, max_length=6)


class SiteContent(_M):
    version: Literal[1] = 1
    brand: Brand
    direction: Direction
    design: Design = Field(default_factory=Design)
    hero: Hero
    sections: list[Section] = Field(min_length=1, max_length=6)
    inquiry: Inquiry
    contact: Contact
    toConfirm: list[_text(240)] = Field(default_factory=list, max_length=20)  # type: ignore[valid-type]


SECTION_IDS = ("today", "site", "crm", "next")


class ProposalSection(_M):
    id: Literal["today", "site", "crm", "next"]
    title: _text(80)  # type: ignore[valid-type]
    body: _text(900)  # type: ignore[valid-type]
    points: list[_text(220)] = Field(default_factory=list, max_length=8)  # type: ignore[valid-type]


class ProposalContent(_M):
    version: Literal[1] = 1
    headline: _text(120)  # type: ignore[valid-type]
    intro: _text(700)  # type: ignore[valid-type]
    sections: list[ProposalSection] = Field(min_length=4, max_length=4)

    @model_validator(mode="after")
    def _order(self) -> ProposalContent:
        if tuple(s.id for s in self.sections) != SECTION_IDS:
            raise ValueError("sections run today, site, crm, next")
        return self


def dump(model: BaseModel) -> dict:
    return model.model_dump(mode="json")
