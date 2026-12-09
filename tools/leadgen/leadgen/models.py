"""Data carried through the pipeline. Each stage returns a new object (model_copy)."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class Place(BaseModel):
    """One business as discovered (Google Maps row or directory entry)."""

    model_config = ConfigDict(frozen=True)

    name: str
    phone: str = ""
    website: str = ""
    address: str = ""
    city: str = ""
    state: str = ""  # 2-letter USPS code when known
    category: str = ""
    categories: tuple[str, ...] = ()
    review_count: int | None = None
    rating: float | None = None
    status: str = ""  # e.g. "Permanently closed"
    maps_url: str = ""
    emails: tuple[str, ...] = ()
    query: str = ""
    segment_key: str = ""  # config segment that produced the query
    source: str = "gmaps"


class Contact(BaseModel):
    model_config = ConfigDict(frozen=True)

    name: str
    title: str
    source_url: str = ""


class Enrichment(BaseModel):
    """Everything learned from the business's own website."""

    model_config = ConfigDict(frozen=True)

    ok: bool = False
    error: str | None = None  # robots_disallowed | unreachable | http_404 | ...
    final_url: str = ""
    pages: tuple[str, ...] = ()
    signals: dict[str, Any] = Field(default_factory=dict)
    page_text: str = ""
    email: str = ""
    email_kind: str = ""  # personal | role | offsite | freemail | gmaps
    phone: str = ""  # first phone on the site, national format; used when Google has none
    people: tuple[Contact, ...] = ()
    # The home page render hit a 403 or challenge page: whether it runs a chat tool is unknown, so the
    # lead goes to the call list rather than being scored as "no chat" (filters.is_blind).
    render_blocked: bool = False


class FactorRating(BaseModel):
    model_config = ConfigDict(frozen=True)

    rating: float
    evidence: str


class ScoreResult(BaseModel):
    model_config = ConfigDict(frozen=True)

    score: int
    capped_by: tuple[str, ...] = ()  # dealbreakers that held the score down (score.SCORE_CAPS)
    breakdown: dict[str, FactorRating]
    segment: str
    decision_maker: Contact | None = None
    reason: str = ""
    outreach_hook: str = ""
    exclude: bool = False
    exclude_why: str = ""
    model: str = ""
    scored_at: str = ""


SizeFit = Literal["right_size", "too_small", "too_big", "unclear"]


class DecisionMakerCheck(BaseModel):
    name: str = ""
    title: str = ""
    is_decision_maker: Literal["yes", "no", "unclear"] = "unclear"
    why: str = ""


class LeadScore(BaseModel):
    """One of Max's four separate scores, 0-5, with the evidence behind it."""

    score: int = Field(ge=0, le=5)
    why: str = ""


class LeadScores(BaseModel):
    """Max's lead rules (2026-12-08): four scores kept apart, never blended into one."""

    ability_to_pay: LeadScore
    sales_process_fit: LeadScore
    launch_control_fit_today: LeadScore
    decision_maker_access: LeadScore


class SourcedFact(BaseModel):
    """A confirmed fact and the page it was read on. Facts without a page we read are dropped."""

    fact: str
    source_url: str


class Verdict(BaseModel):
    fit: bool
    fit_score: int = Field(ge=0, le=100)
    segment: str = ""
    why_lead: str = ""
    rejection_reason: str = ""
    size_maturity: str = ""
    business_model: str = ""
    offerings: str = ""
    likely_needs: str = ""
    size_fit: SizeFit = "unclear"
    decision_maker: DecisionMakerCheck = Field(default_factory=DecisionMakerCheck)
    resembles_rejection: str = ""
    prior_contact: str = ""
    # Dealer profile only (Max's lead rules): confirmed facts kept apart from the assessment.
    scores: LeadScores | None = None
    confirmed_facts: list[SourcedFact] = Field(default_factory=list)
    assessment: str = ""
    existing_systems: str = ""

    def reasons(self) -> dict[str, Any]:
        """What the CRM shows under "Why the AI picked this" (leads.qualification). The dealer-only
        keys are left out when empty, so motorsport rows keep their old shape."""
        out = self.model_dump(exclude={"fit", "fit_score", "segment", "why_lead"})
        for key in ("scores", "confirmed_facts", "assessment", "existing_systems"):
            if not out.get(key):
                out.pop(key, None)
        return out


class Lead(BaseModel):
    model_config = ConfigDict(frozen=True)

    place: Place
    domain: str | None = None
    phone_e164: str = ""
    enrichment: Enrichment | None = None
    exclude_reasons: tuple[str, ...] = ()
    score: ScoreResult | None = None
    verdict: Verdict | None = None  # qualify.py: the fit verdict against the brief

    @property
    def key(self) -> str:
        """Stable identity: the domain, else phone, else name."""
        return self.domain or self.phone_e164 or self.place.name.lower()

    @property
    def excluded(self) -> bool:
        return bool(self.exclude_reasons)

    @property
    def contact(self) -> Contact | None:
        if self.score and self.score.decision_maker:
            return self.score.decision_maker
        if self.enrichment and self.enrichment.people:
            return self.enrichment.people[0]
        return None
