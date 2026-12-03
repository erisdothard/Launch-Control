from __future__ import annotations

from typing import Any

import pytest
from test_qualify import FakeAsker
from test_worker import FakeStore

from leadgen import brief, worker
from leadgen.config import Config
from leadgen.discover.queries import build_queries
from leadgen.pipeline import RunOptions, RunSummary

MAX_BRIEF = (
    "Find 50 independently owned American racing teams that offer arrive-and-drive programs, aren't already "
    "hugely established, and could realistically benefit from a better system for generating inquiries and "
    "filling seats. Find the owners or founders and exclude everyone I've previously contacted."
)


def model_answer(**kw: Any) -> dict[str, Any]:
    base: dict[str, Any] = {
        "summary": "Owner-run US racing teams selling arrive-and-drive seats.",
        "reasoning": "Their revenue is seats; more inquiries answered means fuller grids.",
        "target_count": 50,
        "states": ["FL", "zz", "TX"],
        "segments": ["arrive_and_drive", "endurance_team", "not_a_key"],
        "search_keywords": ["arrive and drive racing team", "race seat rental", "https://evil.example",
                            "arrive and drive racing team"],
        "ideal_customer": "A 2-car endurance team owner who rents seats.",
        "size": "owner-run, 2-30 people, not a national brand",
        "must_have": ["sells seats"],
        "exclude": ["factory teams", "national experiences"],
        "decision_maker_titles": ["Owner", "Founder"],
        "exclude_prior_contacts": True,
        "proposed_segments": [{"name": "Endurance seat rentals", "why": "Seats per race", "fit_score": 92},
                              {"name": "Club race teams", "why": "Smaller", "fit_score": 74},
                              {"name": "Spec series rentals", "why": "x", "fit_score": 140}],
    }
    base.update(kw)
    return base


def test_brief_becomes_bounded_criteria(cfg: Config) -> None:
    asker = FakeAsker(model_answer())
    c = brief.interpret(MAX_BRIEF, cfg, asker, [{"business_name": "Big Speed Corp", "reject_reason": "Too big"}])
    assert c.interpreted and c.target_count == 50 and c.states == ["FL", "TX"]
    assert c.segments == ["arrive_and_drive", "endurance_team"]
    assert c.search_keywords == ["arrive and drive racing team", "race seat rental"]
    assert [s.name for s in c.proposed_segments] == ["Spec series rentals", "Endurance seat rentals", "Club race teams"]
    assert c.proposed_segments[0].fit_score == 100
    prompt = asker.calls[0][1]
    assert MAX_BRIEF in prompt and "Big Speed Corp" in prompt and '"FL"' in prompt


def test_brief_failure_or_no_key_keeps_the_text(cfg: Config) -> None:
    c = brief.interpret(MAX_BRIEF, cfg, FakeAsker(ValueError("bad")))
    assert not c.interpreted and c.brief == MAX_BRIEF and c.error
    assert brief.interpret(MAX_BRIEF, cfg, None).error


def test_apply_adds_brief_keywords_and_keeps_explicit_choices(cfg: Config) -> None:
    c = brief.sanitize(model_answer(), MAX_BRIEF, cfg)
    run_cfg, opts = brief.apply(cfg, RunOptions(states=["GA"], max_queries=40), c)
    assert opts.states == ["GA"]  # chosen on the page: wins over the brief's FL/TX
    assert opts.segments == ["arrive_and_drive", "endurance_team", brief.BRIEF_SEGMENT]
    assert opts.criteria and opts.criteria["summary"].startswith("Owner-run")
    queries = build_queries(run_cfg, opts.states, opts.segments, opts.max_queries)
    assert any(q.text.startswith("race seat rental") for q in queries)
    assert brief.BRIEF_SEGMENT not in cfg.segments  # the shared config is untouched


def test_worker_reads_the_brief_before_searching(cfg: Config, monkeypatch: pytest.MonkeyPatch) -> None:
    seen: dict[str, Any] = {}

    async def fake_run(cfg, opts, run_id=None, progress=None):  # noqa: ANN001
        seen["opts"] = opts
        seen["segments"] = list(cfg.segments)
        return RunSummary(run_dir=cfg.out_path())

    saved: list[Any] = []
    monkeypatch.setattr(worker, "run", fake_run)
    monkeypatch.setattr(worker.qualify, "default_asker", lambda: FakeAsker(model_answer()))
    monkeypatch.setattr(worker.brief, "save", lambda store, run_id, c: saved.append((run_id, c)))
    monkeypatch.setattr(worker.prospector, "after_run", lambda store, run_id: None)
    store = FakeStore({"id": "r1", "params": {"max_queries": 5}, "brief": MAX_BRIEF})
    assert worker.process_one(cfg, store) is True  # type: ignore[arg-type]
    assert store.stages == ["reading the brief"]
    assert saved and saved[0][0] == "r1" and saved[0][1].target_count == 50
    assert seen["opts"].criteria["brief"] == MAX_BRIEF and brief.BRIEF_SEGMENT in seen["segments"]
