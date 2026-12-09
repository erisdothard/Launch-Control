"""Max's lead rules ("additional lead parameters", 2026-12-08) on the dealer profile: seven categories run
as separate searches, four separate scores, confirmed facts with source links kept apart from the
assessment, and the Outreach Writer holding every dealer-profile lead. All businesses here are made up."""

from __future__ import annotations

from typing import Any

import pytest
from conftest import ROOT, make_lead
from test_qualify import answer

from leadgen import outreach_writer as ow
from leadgen import qualify, worker
from leadgen.config import load_config
from leadgen.models import Enrichment
from leadgen.record import lead_row

PAGES = ("https://www.example-marine.com/", "https://www.example-marine.com/about-us",
         "https://www.example-marine.com/financing")


def _lead():  # noqa: ANN202
    lead = make_lead(name="Example Marine Group", website="https://www.example-marine.com/",
                     category="Boat dealer", segment_key="dealer_marine")
    return lead.model_copy(update={"enrichment": Enrichment(
        ok=True, pages=PAGES, final_url=PAGES[0], page_text="[/about-us] Three stores. Sales team of 12.",
        signals={"chat_tech": ["Podium"], "dealer_platform": ["Dealer Spike"]})})


def _scores(pay: int = 4, process: int = 4, today: int = 4, dm: int = 4) -> dict[str, Any]:
    return {"ability_to_pay": {"score": pay, "why": "Three stores and a sales team of 12."},
            "sales_process_fit": {"score": process, "why": "Financing and trade-in forms."},
            "launch_control_fit_today": {"score": today, "why": "Web forms, no texting need."},
            "decision_maker_access": {"score": dm, "why": "Owner named on the about page."}}


def dealer_answer(**kw: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "segment": "Boat dealer", "scores": _scores(), "assessment": "A regional group with a real sales floor.",
        "existing_systems": "Podium chat; Dealer Spike website. No integration needed.",
        "confirmed_facts": [{"fact": "Three store locations.", "source_url": "https://example-marine.com/about-us/"},
                            {"fact": "Sales team of 12.", "source_url": "https://www.example-marine.com/about-us"},
                            {"fact": "Revenue about $20M.", "source_url": "https://some-guess.example/"},
                            {"fact": "  ", "source_url": PAGES[2]}],
    }
    return answer(**{**base, **kw})


class SchemaAsker:
    def __init__(self, reply: dict[str, Any]) -> None:
        self.reply = reply
        self.calls: list[tuple[str, str, dict[str, Any]]] = []

    def ask(self, system: str, prompt: str, schema: dict[str, Any]) -> dict[str, Any]:
        self.calls.append((system, prompt, schema))
        return self.reply


def _qualify(reply: dict[str, Any], buyer: str = "dealer"):  # noqa: ANN202
    asker = SchemaAsker(reply)
    v = qualify.Qualifier(asker, None, [], ["Boat dealer", "Other"], buyer).qualify(_lead())
    return v, asker


# --- separate searches per category ----------------------------------------------------------------

@pytest.mark.parametrize("profile,segment", [
    ("powersports", "dealer_powersports"), ("rv", "dealer_rv"), ("marine", "dealer_marine"),
    ("upfitters", "commercial_upfitter"), ("equipment", "equipment_dealer"),
    ("specialty_builders", "specialty_builder"), ("motorsports_selective", "motorsports_business"),
])
def test_each_category_profile_searches_only_its_segment(profile: str, segment: str) -> None:
    base = load_config(ROOT / "config.yaml")
    params = {"profile": profile, "states": ["FL"]}
    cfg = worker.config_for(params, base)
    assert cfg.score.buyer == "dealer" and segment in cfg.segments
    assert worker.options_from_params(params, cfg).segments == [segment]


def test_dealers_profile_and_explicit_segments_still_work() -> None:
    base = load_config(ROOT / "config.yaml")
    cfg = worker.config_for({"profile": "dealers"}, base)
    assert worker.options_from_params({"profile": "dealers"}, cfg).segments is None
    params = {"profile": "powersports", "segments": ["dealer_rv"]}
    assert worker.options_from_params(params, worker.config_for(params, base)).segments == ["dealer_rv"]


# --- the four scores and the evidence/assessment split ----------------------------------------------

def test_dealer_qualifier_asks_for_the_four_scores_and_sourced_facts() -> None:
    v, asker = _qualify(dealer_answer())
    system, prompt, schema = asker.calls[0]
    assert set(schema["properties"]["scores"]["required"]) == set(qualify.SCORE_KEYS)
    assert {"confirmed_facts", "assessment", "existing_systems", "scores"} <= set(schema["required"])
    assert "Only text messaging is unfinished" in system
    assert "Instant replies, reading lead emails and booking are live" in system
    for page in PAGES:
        assert page in prompt
    assert v is not None and v.fit and v.scores is not None
    assert v.scores.ability_to_pay.score == 4 and v.scores.decision_maker_access.why


def test_only_facts_citing_a_page_we_read_are_kept() -> None:
    v, _ = _qualify(dealer_answer())
    assert v is not None
    assert [(f.fact, f.source_url) for f in v.confirmed_facts] == [
        ("Three store locations.", PAGES[1]), ("Sales team of 12.", PAGES[1])]
    assert v.assessment == "A regional group with a real sales floor."
    assert "Podium" in v.existing_systems


def test_facts_and_scores_reach_the_crm_lead_apart() -> None:
    v, _ = _qualify(dealer_answer())
    cfg = load_config(ROOT / "config.dealers.yaml")
    row = lead_row(_lead().model_copy(update={"verdict": v}), cfg)
    q = row["qualification"]
    assert set(q["scores"]) == set(qualify.SCORE_KEYS)
    assert q["confirmed_facts"][0] == {"fact": "Three store locations.", "source_url": PAGES[1]}
    assert q["assessment"] and q["existing_systems"]
    assert row["signals"]["search_profile"] == "dealer"
    # The candidate row (lead_gen_candidates.qualification) carries the same.
    assert qualify.candidate_row(_lead().model_copy(update={"verdict": v}), None, v)["qualification"]["scores"]


@pytest.mark.parametrize("key", ["ability_to_pay", "sales_process_fit"])
def test_no_evidence_of_budget_or_sales_process_is_never_a_fit(key: str) -> None:
    low = {**_scores(), key: {"score": 1, "why": "One-person shop."}}
    v, _ = _qualify(dealer_answer(scores=low))
    assert v is not None and not v.fit
    assert v.rejection_reason == f"{qualify.SCORE_WORDS[key]}: One-person shop."


@pytest.mark.parametrize("key", ["launch_control_fit_today", "decision_maker_access"])
def test_weak_fit_today_or_no_decision_maker_caps_the_fit_score(key: str) -> None:
    low = {**_scores(), key: {"score": 0, "why": "x"}}
    v, _ = _qualify(dealer_answer(scores=low, fit_score=88))
    assert v is not None and v.fit and v.fit_score == qualify.CAPPED_FIT_SCORE


def test_motorsport_qualifier_is_unchanged_by_the_dealer_rules() -> None:
    v, asker = _qualify(answer(), buyer="motorsport")
    _, prompt, schema = asker.calls[0]
    assert "scores" not in schema["properties"] and "pages_read" not in prompt
    assert v is not None and v.scores is None and not v.confirmed_facts
    reasons = v.reasons()
    assert not {"scores", "confirmed_facts", "assessment", "existing_systems"} & set(reasons)
    row = lead_row(_lead().model_copy(update={"verdict": v}), load_config(ROOT / "config.yaml"))
    assert "search_profile" not in row["signals"]


# --- the Outreach Writer holds every dealer-profile lead ---------------------------------------------

def test_writer_holds_every_category_and_untagged_dealer_profile_leads() -> None:
    labels = {s.label for s in load_config(ROOT / "config.dealers.yaml").segments.values()} - {"Other"}
    assert labels <= ow.DEALER_SEGMENTS
    assert all(ow.held_for_dealer_email({"segment": label}) for label in labels)
    assert ow.held_for_dealer_email({"segment": "Other", "signals": {"search_profile": "dealer"}})
    assert not ow.held_for_dealer_email({"segment": "Arrive & drive", "signals": {}})
    assert not ow.held_for_dealer_email({"segment": "Other", "signals": None})
