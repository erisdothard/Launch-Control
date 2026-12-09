from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest

from leadgen import market_finder as mf
from leadgen import metrics, outreach_writer

NOW = datetime(2026, 12, 9, 18, 0, tzinfo=UTC)


def company(**kw: Any) -> dict[str, Any]:
    c = {"business_name": "Peregryn Motors", "website": "peregryn.com", "segment": "Race car manufacturer",
         "city": "", "state": "TN", "contact_name": "Chris Eby", "contact_title": "CEO",
         "email": "info@peregryn.com", "email_source": "https://peregryn.com/who-we-are", "phone": "",
         "hook": "Peregryn took over the Ultima range and is taking Founder's Edition deposits.",
         "hook_source": "https://peregryn.com/who-we-are", "why_lead": "New US maker, no dealers.",
         "fit_score": 78}
    c.update(kw)
    return c


def reply(*cs: dict[str, Any]) -> str:
    return "Here you go:\n" + json.dumps({"companies": list(cs)})


def test_parse_keeps_a_sourced_lead() -> None:
    [c] = mf.parse(reply(company()))
    assert c["domain"] == "peregryn.com" and c["website"] == "https://peregryn.com"
    assert c["email"] == "info@peregryn.com" and c["fit_score"] == 78


@pytest.mark.parametrize("bad", [
    {"hook_source": ""}, {"hook_source": "peregryn.com"}, {"hook": ""}, {"website": ""},
    {"segment": "Karting"}, {"fit_score": 40}, {"business_name": ""},
])
def test_parse_drops_unsourced_or_off_profile(bad: dict[str, Any]) -> None:
    assert mf.parse(reply(company(**bad))) == []


def test_parse_drops_an_unsourced_email_not_the_lead() -> None:
    [c] = mf.parse(reply(company(email_source="")))
    assert c["email"] == "" and c["email_source"] == ""
    [c] = mf.parse(reply(company(email="not an email")))
    assert c["email"] == ""


def test_parse_survives_junk() -> None:
    assert mf.parse("") == [] and mf.parse("no json") == [] and mf.parse("{bad json}") == []
    assert mf.parse('{"companies": "x"}') == []


def test_lead_row_is_a_draftable_prospect() -> None:
    [c] = mf.parse(reply(company()))
    row = mf.lead_row(c, "2026-12-09")
    assert row["source"] == metrics.PROSPECT_SOURCE and row["score"] == 78 and row["status"] == "new"
    assert row["signals"]["search_profile"] == mf.PROFILE
    # Usable to the Outreach Writer, and not held for the dealer email.
    assert metrics.is_usable(row) and not outreach_writer.held_for_dealer_email(row)
    assert outreach_writer.SEGMENT_TIER[row["segment"]] == 0
    assert "https://peregryn.com/who-we-are" in row["notes"]


def test_every_segment_is_drafted_first_and_never_held() -> None:
    for seg in mf.SEGMENTS:
        assert outreach_writer.SEGMENT_TIER[seg] == 0
        assert seg not in outreach_writer.DEALER_SEGMENTS


class FakeStore:
    def __init__(self, last_done: datetime | None = None, last_search: datetime | None = None) -> None:
        self.last_done = last_done
        self.last_search = last_search
        self.inserted: list[dict[str, Any]] = []
        self.runs: list[dict[str, Any]] = []

    def blocked_companies(self) -> list[dict[str, Any]]:
        return [{"business_name": "Deleted Co", "website": "https://deleted.com"}]

    def _req(self, method: str, path: str, *, prefer: str | None = None, **kw: Any) -> Any:
        params, body = kw.get("params") or {}, kw.get("json")
        data: Any = []
        if path == "agent_runs" and method == "GET":
            when = self.last_search if "evidence->>searched" in params else self.last_done
            data = [{"started_at": when.isoformat()}] if when else []
        elif path == "agent_runs" and method == "POST":
            self.runs.append(dict(body))
            data = [{"id": "run-1"}]
        elif path == "agent_runs" and method == "PATCH":
            self.runs[-1].update(body)
        elif path == "leads" and method == "GET":
            data = []
        elif path == "leads" and method == "POST":
            assert params == {"on_conflict": "domain"} and "ignore-duplicates" in (prefer or "")
            self.inserted += body
            data = body
        return type("R", (), {"json": lambda self_, d=data: d})()


class FakeSearch:
    def __init__(self, replies: list[str]) -> None:
        self.replies = replies
        self.calls = 0

    def search(self, angle: str, exclude: list[str]) -> str:
        self.calls += 1
        return self.replies.pop(0) if self.replies else ""


@pytest.fixture(autouse=True)
def crm(monkeypatch: pytest.MonkeyPatch) -> None:
    existing = [{"id": "1", "business_name": "Wolf Racing Cars", "website": "https://wolfracingcars.com",
                 "signals": {"search_profile": "market-entry"}}]
    monkeypatch.setattr(metrics, "_all", lambda store, table, params, order="id": existing)


def test_checks_daily_searches_weekly() -> None:
    hour, days2, days8 = NOW - timedelta(hours=1), NOW - timedelta(days=2), NOW - timedelta(days=8)
    assert not mf.due(FakeStore(last_done=hour, last_search=days8), NOW)
    assert not mf.due(FakeStore(last_done=days2, last_search=days2), NOW)
    # A pass that only found the pool full doesn't hold off the next search.
    assert mf.due(FakeStore(last_done=days2, last_search=days8), NOW)
    assert mf.due(FakeStore(last_done=days2, last_search=None), NOW)
    assert mf.run_weekly(FakeStore(last_done=hour), NOW, FakeSearch([])) is None


def test_full_pool_skips_the_search(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(mf, "pool_size", lambda store: 20)
    search = FakeSearch([])
    decision = mf.run_weekly(FakeStore(), NOW, search)
    assert search.calls == 0 and "not searching" in (decision or "")
    store = FakeStore()
    mf.run_weekly(store, NOW, FakeSearch([]))
    assert store.runs[-1]["evidence"]["searched"] is False


def test_adds_only_new_companies(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(mf, "pool_size", lambda store: 3)
    search = FakeSearch([
        reply(company(), company(business_name="Wolf", website="https://www.wolfracingcars.com/en")),
        reply(company(business_name="Peregryn again", website="https://peregryn.com/x"),
              company(business_name="Deleted Co", website="deleted.com")),
        reply(company(business_name="Ariel", website="arielmotor.co.uk", email="", email_source="")),
    ])
    store = FakeStore()
    decision = mf.run_weekly(store, NOW, search)
    assert search.calls == len(mf.ANGLES)
    assert [r["domain"] for r in store.inserted] == ["peregryn.com", "arielmotor.co.uk"]
    assert decision == "added 2 market-entry leads (1 with a published email); 3 were waiting"
    assert store.runs[-1]["status"] == "done" and store.runs[-1]["evidence"]["found"] == 2
    assert store.runs[-1]["evidence"]["searched"] is True
