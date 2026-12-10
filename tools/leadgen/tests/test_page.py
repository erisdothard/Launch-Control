"""The page step (leadgen/proposal/page.py): Claude writes the whole page, the server checks and scores it."""

from __future__ import annotations

import json
from typing import Any

import pytest
from test_proposal import ROW, FakeAsker, FakeRows, fake_capture, loop, no_browser, png, site_fixture  # noqa: F401

from leadgen.proposal import page as writer
from leadgen.proposal import page_assets as assets
from leadgen.proposal import page_check
from leadgen.proposal import run as runner

CAR = "https://store.test/p/car.jpg"
BRIEF = "Ridgeline races endurance events. Call 555-201-7788 or write team@ridgeline.test."


class FakeFiles:
    def __init__(self) -> None:
        self.puts: list[tuple[str, bytes, str]] = []

    def public_url(self, name: str) -> str:
        return f"https://store.test/files/{name}"

    def put(self, name: str, data: bytes, content_type: str) -> str:
        self.puts.append((name, data, content_type))
        return f"00000000-0000-0000-0000-000000000001/{name}"


def font_rule(files: FakeFiles) -> str:
    return f"@font-face{{font-family:'Archivo';src:url('{files.public_url('fonts/archivo-v1.woff2')}') format('woff2')}}"


def page_html(files: FakeFiles, body: str = "<h1>Ridgeline Endurance</h1><p>Arrive and drive.</p>", tag: str = "",
              contacts: bool = True) -> str:
    links = "<a href=\"tel:555-201-7788\">Call</a> <a href=\"mailto:team@ridgeline.test\">Write</a>" if contacts else ""
    return (f"<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>Ridgeline{tag}</title>"
            f"<style>{font_rule(files)} body{{font-family:'Archivo',sans-serif}}</style></head><body>"
            f"<img src=\"{CAR}\" width=\"1500\" height=\"843\" alt=\"Car\">{body}"
            f"{links}</body></html>")


def allowed(files: FakeFiles) -> writer.Allowed:
    return writer.allowed_for(fake_capture(), BRIEF, site_fixture(), {"https://example.com/team"}, files)


class PageAsker:
    """Writes the queued pages, then reviews with the queued scores."""

    def __init__(self, pages: list[str], scores: list[float]) -> None:
        self.pages, self.scores = pages, scores
        self.writes: list[tuple[str, list[dict[str, Any]]]] = []

    def ask(self, system: str, content: list[dict[str, Any]], max_tokens: int) -> str:
        if system.startswith(writer.SYSTEM):
            self.writes.append((system, content))
            return json.dumps({"html": self.pages.pop(0)})
        score = self.scores.pop(0)
        return json.dumps({"score": score, "summary": f"scored {score}", "defects": [{"area": "hero", "problem": "p", "fix": "f"}]})


def fake_check(hard: list[bool]):
    shot = png((5, 6, 7), (390, 844))

    def check(browser: Any, html: str, allow_prefix: str = "") -> page_check.Checked:
        ok = hard.pop(0)
        view = {"overflow": 0 if ok else 40, "broken": [], "soft": [], "gap": 0, "errors": []}
        view["failed"] = [] if ok else ["overflow"]
        checks = {"views": {"phone": view, "desktop": {**view}}, "passed": ok, "hard_passed": ok}
        return page_check.Checked(checks, page_check.PageShots(shot, shot, shot, shot))
    return check


def run_page(asker: PageAsker, files: FakeFiles) -> tuple[writer.PageResult | None, list[dict[str, Any]]]:
    return writer.make_page(asker, object(), files, fake_capture(), BRIEF, "Ridgeline Endurance", "Springfield, OH",
                            {"summary": "Cobalt on black."}, site_fixture(), {"https://example.com/team"}, [])


# --- static checks ------------------------------------------------------------------------------------

def test_a_clean_page_has_no_problems() -> None:
    files = FakeFiles()
    assert writer.problems(page_html(files), allowed(files), "Ridgeline Endurance") == []


def test_the_prompt_carries_the_rules_and_the_brief(monkeypatch: pytest.MonkeyPatch) -> None:
    files = FakeFiles()
    monkeypatch.setattr(writer.page_check, "check", fake_check([True]))
    asker = PageAsker([page_html(files)], [8.6])
    run_page(asker, files)
    system, content = asker.writes[0]
    assert "Inventory before design" in system and "Never use these AI-default fonts" in system
    text = content[0]["text"]
    assert BRIEF in text and CAR in text and files.public_url("fonts/archivo-v1.woff2") in text


def test_the_rules_carry_no_disclaimer_or_publishing_steps() -> None:
    rules = writer.RULES.lower()
    assert "disclaimer bar" not in rules and "vercel" not in rules and "~/.claude" not in rules and "syntra" not in rules


def test_time_words_are_refused_but_the_clients_own_sentence_stays() -> None:
    files = FakeFiles()
    ok = allowed(files)
    fast = writer.problems(page_html(files, "<p>Fast turnaround on every seat.</p>"), ok, "Ridgeline Endurance")
    assert any("'fast'" in p for p in fast) and any("'turnaround'" in p for p in fast)
    theirs = writer.allowed_for(fake_capture(), BRIEF + " We ran the 12 hours of Sebring.", site_fixture(), set(), files)
    assert writer.time_problems(page_html(files, "<p>We ran the 12 hours of Sebring.</p>"), theirs, "Ridgeline") == []


def test_foreign_urls_and_contacts_are_refused() -> None:
    files = FakeFiles()
    doc = page_html(files, '<img src="https://cdn.stock.test/hero.jpg" width="10" height="10" alt="x">'
                           '<a href="mailto:sales@invented.test">x</a><a href="tel:999-000-1111">y</a>')
    found = writer.problems(doc, allowed(files), "Ridgeline Endurance")
    assert any("cdn.stock.test" in p for p in found)
    assert any("mailto" in p for p in found) and any("tel:" in p for p in found)


def test_scripts_forms_banned_fonts_and_draft_wording_are_refused() -> None:
    files = FakeFiles()
    doc = page_html(files, "<p>Draft homepage concept.</p><form></form><script>fetch('/x')</script>"
                           "<div style=\"font-family: Inter\">x</div>")
    found = " ".join(writer.problems(doc, allowed(files), "Ridgeline Endurance"))
    assert "<form>" in found and "fetch" in found and "Banned font: Inter" in found and "draft" in found.lower()


# --- rounds -------------------------------------------------------------------------------------------

def test_the_best_round_is_kept_and_stored(monkeypatch: pytest.MonkeyPatch) -> None:
    files = FakeFiles()
    monkeypatch.setattr(writer.page_check, "check", fake_check([True, True, True]))
    pages = [page_html(files, tag=f" r{i}") for i in (1, 2, 3)]
    result, history = run_page(PageAsker(pages, [6.0, 7.5, 7.1]), files)
    assert result is not None and result.score == 7.5
    assert [h["score"] for h in history] == [6.0, 7.5, 7.1]
    stored = [p for p in files.puts if p[0].startswith("site/")]
    assert len(stored) == 1 and b"Ridgeline r2" in stored[0][1] and stored[0][2] == "text/plain"
    assert any(p[0] == "fonts/archivo-v1.woff2" and p[2] == "font/woff2" for p in files.puts)


def test_a_passing_round_stops_the_loop(monkeypatch: pytest.MonkeyPatch) -> None:
    files = FakeFiles()
    monkeypatch.setattr(writer.page_check, "check", fake_check([True]))
    asker = PageAsker([page_html(files)], [8.4])
    result, history = run_page(asker, files)
    assert result is not None and len(history) == 1 and len(asker.writes) == 1


def test_a_better_score_that_fails_hard_checks_is_never_used(monkeypatch: pytest.MonkeyPatch) -> None:
    files = FakeFiles()
    monkeypatch.setattr(writer.page_check, "check", fake_check([True, False, True]))
    result, _ = run_page(PageAsker([page_html(files, tag=f" r{i}") for i in (1, 2, 3)], [6.0, 7.9, 6.5]), files)
    assert result is not None and result.score == 6.5


def test_no_page_when_every_round_fails_hard_checks(monkeypatch: pytest.MonkeyPatch) -> None:
    files = FakeFiles()
    monkeypatch.setattr(writer.page_check, "check", fake_check([False, False, False]))
    result, history = run_page(PageAsker([page_html(files)] * 3, [9.0, 9.0, 9.0]), files)
    assert result is None and len(history) == 3 and not any(h["hard_passed"] for h in history)
    assert not [p for p in files.puts if p[0].startswith("site/")]


def test_a_page_refused_on_static_checks_twice_is_a_failed_round(monkeypatch: pytest.MonkeyPatch) -> None:
    files = FakeFiles()
    monkeypatch.setattr(writer.page_check, "check", fake_check([True]))
    bad = page_html(files, "<p>Quick seats.</p>")
    result, history = run_page(PageAsker([bad, bad, page_html(files)], [8.2]), files)
    assert history[0]["problems"] and result is not None and result.score == 8.2


# --- in the proposal run ------------------------------------------------------------------------------

class FullAsker(FakeAsker):
    """The content loop's fake, plus the page writer and the page reviewer."""

    def __init__(self, scores: list[float], page: str | None, page_scores: list[float]) -> None:
        super().__init__(scores)
        self.page, self.page_scores = page, page_scores

    def ask(self, system: str, content: list[dict[str, Any]], max_tokens: int) -> str:
        if system.startswith(writer.SYSTEM):
            if self.page is None:
                raise RuntimeError("model unavailable")
            return json.dumps({"html": self.page})
        if system.startswith(page_check.REVIEW_SYSTEM):
            return json.dumps({"score": self.page_scores.pop(0), "summary": "page", "defects": []})
        return super().ask(system, content, max_tokens)


@pytest.fixture
def page_files(monkeypatch: pytest.MonkeyPatch) -> FakeFiles:
    files = FakeFiles()
    monkeypatch.setattr(runner.page_assets, "BucketFiles", lambda bucket: files)
    return files


def test_a_passing_page_sets_site_html_path(loop: FakeRows, page_files: FakeFiles, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    monkeypatch.setattr(writer.page_check, "check", fake_check([True]))
    asker = FullAsker([8.4], page_html(page_files, contacts=False), [8.8])
    runner.run_proposal(loop, ROW, asker, browser=no_browser, base="https://crm.test", page_asker=asker)
    assert loop.last("site_html_path").endswith(".html")
    assert loop.last("status") == "ready" and loop.last("review_score") == 8.8
    assert loop.last("captured")["page"]["used"] is True


def test_a_failed_page_step_keeps_the_template(loop: FakeRows, page_files: FakeFiles, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    asker = FullAsker([8.4], None, [])
    runner.run_proposal(loop, ROW, asker, browser=no_browser, base="https://crm.test", page_asker=asker)
    assert not any("site_html_path" in p for p in loop.patches)
    assert loop.last("status") == "ready" and loop.last("review_score") == 8.4
    assert loop.last("captured")["page"]["used"] is False


def test_a_missing_column_keeps_the_template(loop: FakeRows, page_files: FakeFiles, monkeypatch: pytest.MonkeyPatch) -> None:  # noqa: F811
    monkeypatch.setattr(writer.page_check, "check", fake_check([True]))
    real_patch = loop.patch

    def patch(pid: str, **fields: Any) -> None:
        if "site_html_path" in fields:
            raise RuntimeError("column site_html_path does not exist")
        real_patch(pid, **fields)

    loop.patch = patch  # type: ignore[method-assign]
    asker = FullAsker([8.4], page_html(page_files, contacts=False), [8.8])
    runner.run_proposal(loop, ROW, asker, browser=no_browser, base="https://crm.test", page_asker=asker)
    assert loop.last("status") == "ready" and loop.last("review_score") == 8.4
    assert loop.last("captured")["page"]["used"] is False


def test_fonts_bundled_exist_with_licences_and_none_is_banned() -> None:
    for fam in assets.FAMILIES:
        assert not any(b.lower() in fam.name.lower() for b in writer.BANNED_FONTS), fam.name
        for f in fam.files:
            assert (assets.FONT_DIR / f.file).read_bytes()[:4] == b"wOF2"
    licences = {p.name for p in assets.FONT_DIR.glob("OFL-*.txt")}
    assert len(licences) == len(assets.FAMILIES)
