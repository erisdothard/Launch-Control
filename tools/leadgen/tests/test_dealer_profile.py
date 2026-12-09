"""The dealer profile (config.dealers.yaml, score.buyer: dealer): independent powersports, RV and marine
dealers. Crew update 2026-12-08b, Version A: it sits beside the motorsport profile and changes nothing
the motorsport profile does. All businesses and hosts here are made up."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from conftest import ROOT, TODAY, make_lead
from test_qualify import FakeAsker, answer
from test_score import FakeClient, _llm_json, _resp

from leadgen import brief, qualify
from leadgen.config import FACTOR_KEYS, Config, Segment, load_config
from leadgen.discover.queries import build_queries
from leadgen.enrich import fingerprints
from leadgen.enrich.crawl import CrawlResult, Page
from leadgen.enrich.extract import build_enrichment
from leadgen.filters import is_blind, post_crawl_reasons
from leadgen.models import Enrichment, FactorRating
from leadgen.pipeline import RunOptions
from leadgen.prompt import (
    DEALER_FACTOR_RUBRIC,
    DEALER_SYSTEM_PROMPT,
    FACTOR_RUBRIC,
    SYSTEM_PROMPT,
    rubric,
    system_prompt,
    user_payload,
)
from leadgen.score import DEALER_CAPS, MOTORSPORT_CAPS, Scorer, caps_for, final_score, weighted_score

W = {k: 1.0 for k in FACTOR_KEYS}

# Max's seven categories (lead rules 2026-12-08), one segment each.
CATEGORY_LABELS = {
    "dealer_powersports": "Powersports dealer",
    "dealer_rv": "RV dealer",
    "dealer_marine": "Boat dealer",
    "commercial_upfitter": "Commercial upfitter",
    "equipment_dealer": "Equipment dealer",
    "specialty_builder": "Specialty vehicle builder",
    "motorsports_business": "Motorsports business",
}


def _ratings(**over: int) -> dict[str, FactorRating]:
    return {k: FactorRating(rating=over.get(k, 5), evidence="") for k in FACTOR_KEYS}


@pytest.fixture
def dealer_cfg(tmp_path: Path) -> Config:
    c = load_config(ROOT / "config.dealers.yaml")
    return c.model_copy(update={"out_dir": str(tmp_path / "out")})


def _dealer_lead(**signals: Any):  # noqa: ANN202
    lead = make_lead(name="Example Powersports", website="https://www.example-powersports.com/",
                     category="Motorcycle dealer", segment_key="dealer_powersports")
    return lead.model_copy(update={"enrichment": Enrichment(ok=True, pages=("https://example-powersports.com/",),
                                                             signals=signals)})


# --- config -------------------------------------------------------------------------------------------

def test_dealer_config_loads_beside_the_motorsport_one(dealer_cfg: Config) -> None:
    assert dealer_cfg.score.buyer == "dealer"
    assert set(dealer_cfg.segments) == {*CATEGORY_LABELS, "other"}
    assert {k: dealer_cfg.segments[k].label for k in CATEGORY_LABELS} == CATEGORY_LABELS
    assert not dealer_cfg.tracks and not dealer_cfg.champcar.enabled
    assert all(not s.near_tracks for k, s in dealer_cfg.segments.items() if k != "other")
    assert {"Car dealer", "Used car dealer"} <= set(dealer_cfg.filters.excluded_categories)
    live = load_config(ROOT / "config.yaml")
    assert live.score.buyer == "motorsport"  # the default: the live profile is untouched
    assert not set(dealer_cfg.segments) - {"other"} & set(live.segments)


def test_dealer_queries_never_run_near_tracks(dealer_cfg: Config, cfg: Config) -> None:
    queries = build_queries(dealer_cfg, ["MO"], None, 50)
    assert queries and all(" in " in q.text and "near " not in q.text for q in queries)
    assert {q.place for q in queries} == {"Osage Beach", "Branson", "Lake Ozark"}
    # A track-skipping segment in the motorsport config keeps only its metro searches.
    boats = Segment(label="Boat dealer", keywords=["boat dealer"], near_tracks=False)
    mixed = cfg.model_copy(update={"segments": {**cfg.segments, "dealer_marine": boats}})
    rows = build_queries(mixed, ["FL"], ["dealer_marine"], 100)
    assert rows and all(q.text.startswith("boat dealer in ") for q in rows)


def test_segment_places_replace_the_state_metros(cfg: Config) -> None:
    seg = Segment(label="RV dealer", keywords=["rv dealer"], near_tracks=False,
                  places=["Elkhart, IN", "Ocala, FL", "Tampa, FL"])
    c = cfg.model_copy(update={"segments": {**cfg.segments, "dealer_rv": seg}})
    texts = [q.text for q in build_queries(c, ["FL", "IN"], ["dealer_rv"], 100)]
    assert sorted(texts) == ["rv dealer in Elkhart, IN", "rv dealer in Ocala, FL", "rv dealer in Tampa, FL"]


def test_brief_keywords_skip_tracks_on_the_dealer_profile(dealer_cfg: Config, cfg: Config) -> None:
    c = brief.Criteria(brief="boat dealers in Florida", interpreted=True, search_keywords=["boat dealer"])
    run_cfg, opts = brief.apply(dealer_cfg, RunOptions(states=["FL"]), c)
    assert run_cfg.segments[brief.BRIEF_SEGMENT].near_tracks is False
    # The motorsport profile keeps searching near tracks for its briefs.
    run_cfg, _ = brief.apply(cfg, RunOptions(states=["FL"]), c)
    assert run_cfg.segments[brief.BRIEF_SEGMENT].near_tracks is True
    assert qualify.DEALER_OFFER in brief.system_prompt("dealer")
    assert brief.system_prompt() == brief.SYSTEM


# --- scoring text -------------------------------------------------------------------------------------

def test_dealer_scoring_text_reaches_the_model() -> None:
    assert set(DEALER_FACTOR_RUBRIC) == set(FACTOR_RUBRIC) == set(FACTOR_KEYS)
    changed = {k for k in FACTOR_KEYS if DEALER_FACTOR_RUBRIC[k] != FACTOR_RUBRIC[k]}
    assert changed == {"booking_need", "niche_fit", "weak_backend", "decision_maker_size"}
    # The factor list is built from the dealer rubric, not just the intro swapped.
    assert DEALER_FACTOR_RUBRIC["niche_fit"] in DEALER_SYSTEM_PROMPT
    assert FACTOR_RUBRIC["niche_fit"] not in DEALER_SYSTEM_PROMPT
    assert "not motorsport at all" not in DEALER_SYSTEM_PROMPT and "OEMs" not in DEALER_SYSTEM_PROMPT
    assert system_prompt("dealer") is DEALER_SYSTEM_PROMPT and rubric("dealer") is DEALER_FACTOR_RUBRIC
    assert system_prompt() is SYSTEM_PROMPT and FACTOR_RUBRIC["niche_fit"] in SYSTEM_PROMPT


def test_new_site_signals_reach_the_scorer() -> None:
    lead = _dealer_lead(dealer_platform=["Dealer Spike"], form_only=True, sms_link=False, chat_tech=[])
    facts = json.loads(user_payload(lead, ["Powersports dealer", "Other"], 100).split("Facts:\n", 1)[1]
                       .split("\n\n<website_text>", 1)[0])
    assert facts["site_signals"] == {"dealer_platform": ["Dealer Spike"], "form_only": True, "sms_link": False,
                                     "chat_tech": []}


# --- caps ---------------------------------------------------------------------------------------------

def test_dealer_on_a_dealer_platform_without_chat_is_not_capped() -> None:
    assert final_score(_ratings(weak_backend=4), W, DEALER_CAPS) == (weighted_score(_ratings(weak_backend=4), W), [])


def test_dealer_caps_follow_max_rules() -> None:
    assert final_score(_ratings(weak_backend=1), W, DEALER_CAPS) == \
        (64, ["already runs a full follow-up operation or needs complex integrations"])
    assert final_score(_ratings(niche_fit=1), W, DEALER_CAPS) == \
        (40, ["no real sales operation in the searched category"])
    assert final_score(_ratings(niche_fit=2), W, DEALER_CAPS) == (64, ["only partly fits the category"])
    assert final_score(_ratings(decision_maker_size=0), W, DEALER_CAPS) == (49, ["too small to pay, or an enterprise"])


def test_dealer_scoring_drops_store_count_and_independent_preference() -> None:
    text = DEALER_SYSTEM_PROMPT
    assert "1-5 stores" not in text and "more than 5 stores" not in text and "owner-run" not in text
    assert "regional multi-location group" in DEALER_FACTOR_RUBRIC["decision_maker_size"]
    assert "Store count alone is not fit" in DEALER_FACTOR_RUBRIC["niche_fit"]
    assert "'independent' is not evidence" in DEALER_FACTOR_RUBRIC["niche_fit"]
    # A chat widget is no longer what rates weak_backend down.
    assert "chat widget alone is not a reason" in DEALER_FACTOR_RUBRIC["weak_backend"]
    assert "Podium" not in DEALER_FACTOR_RUBRIC["weak_backend"]
    for category in ("upfitter", "equipment dealer", "specialty vehicle builder", "race school"):
        assert category in text
    for excluded in ("one-person", "clubs", "low-budget event", "pure e-commerce", "complex procurement"):
        assert excluded in text


def test_motorsport_caps_are_unchanged() -> None:
    assert caps_for() is MOTORSPORT_CAPS and caps_for("dealer") is DEALER_CAPS
    assert final_score(_ratings(weak_backend=1), W) == (64, ["already runs a CRM or booking system"])
    assert final_score(_ratings(niche_fit=1), W) == (40, ["not a motorsport business"])
    assert final_score(_ratings(niche_fit=1), W) == final_score(_ratings(niche_fit=1), W, MOTORSPORT_CAPS)


async def test_dealer_scorer_sends_dealer_text_and_keeps_its_own_cache(dealer_cfg: Config, cfg: Config,
                                                                       tmp_path: Path) -> None:
    lead = _dealer_lead()
    client = FakeClient(beta=[_resp(_llm_json(segment="Powersports dealer"))])
    scorer = Scorer(dealer_cfg.score, dealer_cfg.segment_labels, tmp_path, client=client)  # type: ignore[arg-type]
    res = await scorer.score(lead)
    assert res and res.segment == "Powersports dealer"
    assert client.beta.messages.calls[0]["system"][0]["text"] == DEALER_SYSTEM_PROMPT
    # Same lead, motorsport profile: the dealer score in the cache is not reused.
    other = FakeClient(beta=[_resp(_llm_json())])
    moto = Scorer(cfg.score, cfg.segment_labels, tmp_path, client=other)  # type: ignore[arg-type]
    assert await moto.score(lead) and len(other.beta.messages.calls) == 1
    assert other.beta.messages.calls[0]["system"][0]["text"] == SYSTEM_PROMPT


# --- chat and texting tools ---------------------------------------------------------------------------

def test_chat_tools_are_matched_by_host_only() -> None:
    hosts = {"www.podium.com", "chat-cdn.impel.ai", "int-widget-events.kenect.com", "app.tecobi.com"}
    assert fingerprints.detect_chat_hosts(hosts) == ["Impel", "Kenect", "Podium", "TECOBI"]
    # Look-alikes and non-chat hosts from the same vendors.
    assert fingerprints.detect_chat_hosts({"notpodium.com", "cdn.impel.io", "review-carousel-resource.kenect.com",
                                           "podium.com.evil.test"}) == []
    assert fingerprints.detect(["<p>We opted out of Podium, Kenect and Gubagoo.</p>"]).get("chat") is None


def test_kenect_loader_alone_needs_a_texting_sign() -> None:
    loader = {"resource.kenect.com"}
    assert fingerprints.detect_chat_hosts(loader) == []
    assert fingerprints.chat_needs_check(loader) == ["Kenect"]
    assert fingerprints.detect_chat_hosts(loader, texting=True) == ["Kenect"]
    assert fingerprints.chat_needs_check(loader, texting=True) == []


def test_raw_page_fallback_reads_script_sources_not_text() -> None:
    html = (
        '<!-- <script src="https://widget.podium.com/old.js"></script> -->'
        '<script async src="//code.tidio.co/abc.js"></script>'
        '<script>var s = document.createElement("script"); s.src = "https://connect.gubagoo.io/x.js";'
        'var optOut = ["podium.com", "kenect.com"];</script>'
        '<a href="https://www.drivecentric.com/">a link, not a loader</a>'
    )
    assert fingerprints.script_hosts(html) == {"code.tidio.co", "connect.gubagoo.io"}
    assert fingerprints.detect_chat_hosts(fingerprints.script_hosts(html)) == ["Gubagoo", "Tidio"]


def test_dealer_platforms_detected_without_lookalikes() -> None:
    found = fingerprints.detect(['<script src="https://static.dealer.com/v.js"></script> dealerspike dx1app'])
    assert found["dealer_platform"] == ["DX1", "Dealer Spike", "Dealer.com"]
    assert fingerprints.detect(["https://www.mydealer.com/ and best-dealer.com/"])["dealer_platform"] == []


def _crawl(html: str, **kw: Any) -> CrawlResult:
    return CrawlResult(start_url="https://example-powersports.com/",
                       pages=(Page("https://example-powersports.com/", 200, html),), **kw)


def test_enrichment_signals_for_a_form_only_dealer() -> None:
    html = ('<html><body><script src="https://cdn.dealerspike.com/site.js"></script>'
            '<form><input name="email"></form><p>Used side-by-sides in stock.</p></body></html>')
    s = build_enrichment(_crawl(html), (), TODAY, 2000).signals
    assert s["dealer_platform"] == ["Dealer Spike"] and s["chat_tech"] == [] and s["sms_link"] is False
    assert s["form_only"] is True and s["chat_check"] == []


def test_enrichment_signals_for_a_dealer_with_chat_or_texting() -> None:
    chat = build_enrichment(_crawl('<form></form><script src="https://int-widget-events.kenect.com/w.js"></script>'),
                            (), TODAY, 2000).signals
    assert chat["chat_tech"] == ["Kenect"] and chat["form_only"] is False
    sms = build_enrichment(_crawl('<form></form><a href="sms:+15555550100">Text us</a>'), (), TODAY, 2000).signals
    assert sms["sms_link"] is True and "text us" in sms["phrases"] and sms["form_only"] is False
    # Hosts a rendered page requested count too, and the Kenect loader counts once the page says "text us".
    rendered = build_enrichment(_crawl("<p>Text us about any unit.</p>", hosts=("resource.kenect.com",)),
                                (), TODAY, 2000).signals
    assert rendered["chat_tech"] == ["Kenect"]
    unsure = build_enrichment(_crawl("<p>Call us.</p>", hosts=("resource.kenect.com",)), (), TODAY, 2000).signals
    assert unsure["chat_tech"] == [] and unsure["chat_check"] == ["Kenect"]


# --- filters ------------------------------------------------------------------------------------------

def test_dealer_run_keeps_dealers_already_on_chat_or_text(dealer_cfg: Config) -> None:
    """Max's lead rules: an existing chat tool is flagged for the qualifier, never a reason to drop."""
    f = dealer_cfg.filters
    assert post_crawl_reasons(_dealer_lead(chat_tech=["Kenect", "Podium"]), f, TODAY, "dealer") == []
    assert post_crawl_reasons(_dealer_lead(chat_tech=[], sms_link=True), f, TODAY, "dealer") == []
    assert post_crawl_reasons(_dealer_lead(chat_tech=[], sms_link=False, form_only=True), f, TODAY, "dealer") == []
    # Old candidate rows still read in plain English.
    assert qualify.plain_reason("has_chat:Kenect") == "Already answers inquiries with a chat or text tool (Kenect)"
    assert qualify.stage_of("has_chat:sms") == "website"
    # The chat tool still reaches the qualifier as an existing system to flag.
    assert '"chat_tech": ["Kenect"]' in qualify.qualify_prompt(_dealer_lead(chat_tech=["Kenect"]), None, "", ["Other"],
                                                               "dealer")


def test_substantial_single_dealers_are_not_dropped_as_chains(dealer_cfg: Config) -> None:
    from leadgen.filters import pre_crawl_reasons
    lead = _dealer_lead()
    busy = lead.model_copy(update={"place": lead.place.model_copy(update={"review_count": 2442})})
    assert pre_crawl_reasons(busy, dealer_cfg.filters) == []


def test_motorsport_run_keeps_leads_with_chat(cfg: Config) -> None:
    lead = _dealer_lead(chat_tech=["Podium"], sms_link=True)
    assert post_crawl_reasons(lead, cfg.filters, TODAY) == []
    assert post_crawl_reasons(lead, cfg.filters, TODAY, "motorsport") == []


def test_blocked_render_goes_to_the_call_list_not_scored_as_no_chat() -> None:
    lead = _dealer_lead(chat_tech=[])
    assert not is_blind(lead)
    blocked = lead.model_copy(update={"enrichment": lead.enrichment.model_copy(update={"render_blocked": True})})
    assert is_blind(blocked)


# --- qualifier ----------------------------------------------------------------------------------------

def test_dealer_qualifier_judges_against_the_dealer_offer() -> None:
    asker = FakeAsker(answer(segment="Other"))
    lead = _dealer_lead(chat_tech=[], sms_link=False, dealer_platform=["ARI"], form_only=True)
    v = qualify.Qualifier(asker, None, [], ["Powersports dealer", "Other"], "dealer").qualify(lead)
    assert v is not None
    system, prompt = asker.calls[0]
    assert system == qualify.DEALER_SYSTEM and "regional multi-location group" in system
    assert "Store count alone is not fit" in system and "1-5" not in system and "more than 5" not in system
    assert "regional multi-location group or a substantial single-location business" in prompt
    for key in ("chat_tech", "sms_link", "dealer_platform", "form_only", "pages_read"):
        assert f'"{key}"' in prompt


def test_motorsport_qualifier_text_is_unchanged() -> None:
    asker = FakeAsker(answer())
    qualify.Qualifier(asker, None, [], ["Other"]).qualify(_dealer_lead())
    system, prompt = asker.calls[0]
    assert system == qualify.SYSTEM and qualify.OFFER in system
    assert "sales staff or systems already" in system and "owner-run motorsport business" in prompt


def test_worker_loads_the_dealer_profile_by_name():
    from leadgen import worker
    from leadgen.config import PACKAGE_ROOT, load_config
    base = load_config(PACKAGE_ROOT / "config.yaml")
    dealer = worker.config_for({"profile": "dealers"}, base)
    assert dealer.score.buyer == "dealer"
    assert worker.config_for({}, base) is base
    assert worker.config_for({"profile": "nope"}, base) is base


def test_writer_holds_dealer_leads():
    from leadgen import outreach_writer as ow
    assert {"Powersports dealer", "RV dealer", "Boat dealer"} <= ow.DEALER_SEGMENTS
