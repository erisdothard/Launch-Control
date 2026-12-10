"""Build proposal: the content models (against the CRM's own fixtures), the build step's guards, colour
and screenshot helpers, and the capture -> build -> review -> iterate loop with fakes (no network)."""

from __future__ import annotations

import copy
import io
import json
from contextlib import contextmanager
from pathlib import Path
from typing import Any

import pytest
from PIL import Image
from pydantic import ValidationError

from leadgen.proposal import build as builder
from leadgen.proposal import media
from leadgen.proposal import review as reviewer
from leadgen.proposal import run as runner
from leadgen.proposal.capture import Candidate, Capture, Source, page_palette
from leadgen.proposal.content import ProposalContent, SiteContent

CRM_FIXTURES = Path(__file__).resolve().parents[3] / "crm" / "src" / "lib" / "proposals" / "fixtures"


def site_fixture() -> dict[str, Any]:
    return json.loads((CRM_FIXTURES / "site.json").read_text())


def proposal_fixture() -> dict[str, Any]:
    return json.loads((CRM_FIXTURES / "proposal.json").read_text())


def png(color: tuple[int, int, int], size: tuple[int, int] = (600, 400)) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", size, color).save(out, "PNG")
    return out.getvalue()


def fake_capture() -> Capture:
    cap = Capture()
    cap.sources = [Source(url="https://example.com/team", kind="link", ok=True, title="Team", text="# Ridgeline\nArrive and drive.")]
    cap.images = [
        Candidate("img-1", "https://example.com/logo.png", "https://example.com/team", "Ridgeline logo", "logo", png((31, 79, 209), (200, 200)),
                  {"src": "https://store.test/p/logo.png", "width": 200, "height": 200}),
        Candidate("img-2", "https://example.com/car.jpg", "https://example.com/team", "Car", "photo", png((200, 30, 30)),
                  {"src": "https://store.test/p/car.jpg", "width": 1500, "height": 843}),
    ]
    cap.palette = ["#1f4fd1"]
    return cap


def model_site() -> dict[str, Any]:
    """The CRM fixture as Claude would write it: image ids instead of image objects."""
    s = site_fixture()
    s["brand"]["logo"] = "img-1"
    s["hero"]["image"] = "img-2"
    s["contact"]["links"] = [{"label": "Team page", "href": "https://example.com/team"}, {"label": "Made up", "href": "https://invented.test"}]
    s["sections"][3]["links"] = [{"label": "Clips", "href": "https://example.com/team", "kind": "video"}]
    return s


# --- content models -----------------------------------------------------------------------------------

def test_crm_fixtures_validate() -> None:
    site = SiteContent.model_validate(site_fixture())
    assert site.sections[0].kind == "offers"
    assert site.sections[0].items[1].confirm is False
    assert len(ProposalContent.model_validate(proposal_fixture()).sections) == 4


@pytest.mark.parametrize("mutate", [
    lambda s: s["brand"]["colors"].update(primary="blue"),
    lambda s: s["sections"][0].update(kind="carousel"),
    lambda s: s["contact"]["links"][0].update(href="javascript:alert(1)"),
    lambda s: s["hero"].update(title="x" * 91),
    lambda s: s.update(sections=s["sections"] * 2),
])
def test_bad_site_content_is_refused(mutate: Any) -> None:
    s = site_fixture()
    mutate(s)
    with pytest.raises(ValidationError):
        SiteContent.model_validate(s)


def test_proposal_sections_must_be_in_order() -> None:
    p = proposal_fixture()
    p["sections"].reverse()
    with pytest.raises(ValidationError):
        ProposalContent.model_validate(p)


# --- build guards -------------------------------------------------------------------------------------

def test_parse_json_reads_fenced_and_bare() -> None:
    assert builder.parse_json('Here:\n```json\n{"a": 1}\n```') == {"a": 1}
    assert builder.parse_json('ok {"b": [1, 2]} done') == {"b": [1, 2]}
    with pytest.raises(ValueError):
        builder.parse_json("no json here")


def test_resolve_maps_images_and_drops_links_not_from_a_source() -> None:
    cap = fake_capture()
    site = builder.resolve(model_site(), cap, {"https://example.com/team"})
    assert site["brand"]["logo"]["src"] == "https://store.test/p/logo.png"
    assert site["hero"]["image"]["width"] == 1500
    assert [ln["label"] for ln in site["contact"]["links"]] == ["Team page"]
    SiteContent.model_validate(site)


def test_unknown_image_id_becomes_null() -> None:
    s = model_site()
    s["hero"]["image"] = "img-99"
    assert builder.resolve(s, fake_capture(), set())["hero"]["image"] is None


def test_em_dashes_and_exclamations_are_cleaned_but_ids_kept() -> None:
    cleaned = builder._clean_text({"title": "Race with us — today!", "id": "race-with-us", "href": "https://x.test/a!b"})
    assert cleaned == {"title": "Race with us, today.", "id": "race-with-us", "href": "https://x.test/a!b"}


def test_to_ids_is_the_reverse_of_resolve() -> None:
    cap = fake_capture()
    site = builder.resolve(model_site(), cap, {"https://example.com/team"})
    back = builder.to_ids(site, cap)
    assert back["brand"]["logo"] == "img-1"
    assert back["hero"]["image"] == "img-2"


def test_copy_problems_flags_speed_claims_but_not_the_feature_name() -> None:
    site = SiteContent.model_validate(site_fixture())
    ok = ProposalContent.model_validate(proposal_fixture())
    assert builder.copy_problems(site, ok) == []
    bad = proposal_fixture()
    bad["intro"] = "We reply fast to every lead."
    problems = builder.copy_problems(site, ProposalContent.model_validate(bad))
    assert problems and "'fast'" in problems[0]


def test_direction_drops_unknown_ids_and_bad_colours() -> None:
    class A:
        def ask(self, system: str, content: list[dict[str, Any]], max_tokens: int) -> str:
            return json.dumps({"summary": "s", "logo": "img-1", "hero_image": "img-7", "gallery": ["img-2", "img-9"],
                               "colors": {"primary": "blue", "secondary": "#ffffff"}})

    d = builder.direction(A(), fake_capture(), "brief", "Ridgeline")
    assert d["logo"] == "img-1" and d["hero_image"] is None and d["gallery"] == ["img-2"]
    assert d["colors"] == {"primary": "#1f4fd1", "secondary": "#ffffff", "tertiary": None}


# --- colour and screenshot helpers ---------------------------------------------------------------------

def test_page_palette_drops_greys_and_ranks_by_use() -> None:
    colors = {"rgb(255, 255, 255)": 50, "rgb(30, 30, 30)": 40, "rgb(128, 128, 128)": 9, "rgb(31, 79, 209)": 6, "rgb(227, 38, 29)": 9}
    assert page_palette(colors, "#00ff00") == ["#e3261d", "#1f4fd1", "#00ff00"]


def test_dominant_colors_finds_the_brand_colour_on_white() -> None:
    img = Image.new("RGB", (100, 100), (255, 255, 255))
    for x in range(20, 80):
        for y in range(20, 80):
            img.putpixel((x, y), (31, 79, 209))
    out = io.BytesIO()
    img.save(out, "PNG")
    found = media.dominant_colors(out.getvalue())
    assert found
    r, g, b = (int(found[0][i : i + 2], 16) for i in (1, 3, 5))
    assert b > 180 and r < 60


def test_tiles_cut_from_the_top_and_cap() -> None:
    tall = png((10, 10, 10), (1440, 5000))
    parts = media.tiles(tall, 1000, 3, width=720)
    assert len(parts) == 3 and parts[0].size == (720, 500)


def test_normalise_refuses_non_images_and_keeps_logo_alpha() -> None:
    assert media.normalise(b"not an image") is None
    rgba = io.BytesIO()
    Image.new("RGBA", (64, 64), (0, 0, 0, 0)).save(rgba, "PNG")
    assert media.normalise(rgba.getvalue(), keep_alpha=True).content_type == "image/png"
    assert media.normalise(rgba.getvalue()).content_type == "image/jpeg"


def test_a_logo_on_a_flat_dark_square_loses_the_square_but_a_white_one_keeps_it() -> None:
    def logo(ground: tuple[int, int, int]) -> bytes:
        img = Image.new("RGB", (80, 40), ground)
        img.paste((244, 210, 31), (20, 10, 60, 30))
        img.paste((60, 52, 20), (18, 8, 62, 32))  # a soft edge between ground and mark
        img.paste((244, 210, 31), (20, 10, 60, 30))
        img.putpixel((0, 0), (17, 13, 12))  # a ground that is flat but not exact, so its mean is fractional
        out = io.BytesIO()
        img.save(out, "JPEG", quality=95)
        return out.getvalue()

    dark = media.normalise(logo((12, 12, 12)), keep_alpha=True)
    assert dark.content_type == "image/png"
    cleared = Image.open(io.BytesIO(dark.data))
    assert cleared.getpixel((2, 2))[3] == 0 and cleared.getpixel((40, 20))[3] == 255
    assert media.normalise(logo((255, 255, 255)), keep_alpha=True).content_type == "image/jpeg"
    assert media.normalise(png((200, 30, 30), (300, 200))).content_type == "image/jpeg"  # photos untouched


# --- the loop -----------------------------------------------------------------------------------------

class FakeRows:
    def __init__(self) -> None:
        self.patches: list[dict[str, Any]] = []
        self.store = object()

    def patch(self, proposal_id: str, **fields: Any) -> None:
        self.patches.append(fields)

    def lead(self, lead_id: str) -> dict[str, Any]:
        return {"id": lead_id, "business_name": "Ridgeline Endurance", "city": "Springfield", "state": "OH"}

    def last(self, key: str) -> Any:
        return next(p[key] for p in reversed(self.patches) if key in p)


class FakeAsker:
    def __init__(self, scores: list[float]) -> None:
        self.scores = scores
        self.calls: list[str] = []

    def ask(self, system: str, content: list[dict[str, Any]], max_tokens: int) -> str:
        if system == builder.DIRECTION_SYSTEM:
            self.calls.append("direction")
            return json.dumps({"summary": "Cobalt on black.", "logo": "img-1", "hero_image": "img-2", "gallery": [],
                               "colors": {"primary": "#1f4fd1", "secondary": None, "tertiary": None}})
        if system == builder.BUILD_SYSTEM:
            self.calls.append("build")
            site = model_site()
            site["hero"]["title"] = f"Round {self.calls.count('build')} headline"
            return json.dumps({"site": site, "proposal": proposal_fixture()})
        self.calls.append("review")
        score = self.scores.pop(0)
        return json.dumps({"score": score, "summary": f"scored {score}", "defects": [{"area": "hero", "problem": "p", "fix": "f"}]})


@pytest.fixture
def loop(monkeypatch: pytest.MonkeyPatch) -> FakeRows:
    class FakeBucket:
        def __init__(self, store: Any, pid: str) -> None:
            pass

        def put(self, enc: media.Encoded, stem: str) -> dict[str, Any]:
            return {"src": f"https://store.test/{stem}.jpg", "width": enc.width, "height": enc.height}

    shot = png((5, 6, 7), (1440, 900))
    monkeypatch.setattr(runner.media, "Bucket", FakeBucket)
    monkeypatch.setattr(runner, "capture", lambda b, bucket, url, links, progress=None: fake_capture())
    monkeypatch.setattr(runner.reviewer, "screenshot", lambda b, url: reviewer.Shots(shot, shot, shot, shot))
    monkeypatch.setattr(runner.reviewer, "qa", lambda b, url: {"views": {}, "passed": True})
    return FakeRows()


@contextmanager
def no_browser():
    yield object()


ROW = {"id": "00000000-0000-0000-0000-000000000001", "lead_id": "00000000-0000-0000-0000-000000000002",
       "token": "t" * 43, "input_url": None, "input_links": ["https://example.com/team"], "input_brief": "Ridgeline races."}


def test_iterates_until_it_passes_and_records_every_round(loop: FakeRows) -> None:
    asker = FakeAsker([6.5, 8.4])
    runner.run_proposal(loop, ROW, asker, browser=no_browser, base="https://crm.test")
    assert asker.calls == ["direction", "build", "review", "build", "review"]
    assert loop.last("status") == "ready"
    assert loop.last("review_score") == 8.4
    assert loop.last("rounds") == 2
    assert [h["score"] for h in loop.last("review_history")] == [6.5, 8.4]
    assert loop.last("site_content")["hero"]["title"] == "Round 2 headline"
    assert loop.last("captured")["concept"]["desktop"]["src"].startswith("https://store.test/concept-desktop")


def test_stops_after_three_reviews_and_keeps_the_best_round(loop: FakeRows) -> None:
    asker = FakeAsker([6.0, 7.5, 7.1])
    runner.run_proposal(loop, ROW, asker, browser=no_browser, base="https://crm.test")
    assert asker.calls.count("review") == 3
    assert loop.last("status") == "ready"
    assert loop.last("review_score") == 7.5
    assert loop.last("site_content")["hero"]["title"] == "Round 2 headline"


def test_a_failure_marks_the_row_failed_with_the_reason(loop: FakeRows, monkeypatch: pytest.MonkeyPatch) -> None:
    def broken(*a: Any, **k: Any) -> Capture:
        raise RuntimeError("browser crashed")

    monkeypatch.setattr(runner, "capture", broken)
    runner.run_proposal(loop, ROW, FakeAsker([]), browser=no_browser, base="https://crm.test")
    assert loop.last("status") == "failed"
    assert "browser crashed" in loop.last("error")


def test_nothing_readable_and_no_brief_fails(loop: FakeRows, monkeypatch: pytest.MonkeyPatch) -> None:
    empty = Capture(sources=[Source(url="https://x.test", kind="link", ok=False, error="timeout")])
    monkeypatch.setattr(runner, "capture", lambda *a, **k: empty)
    row = {**copy.deepcopy(ROW), "input_brief": ""}
    runner.run_proposal(loop, row, FakeAsker([]), browser=no_browser, base="https://crm.test")
    assert loop.last("status") == "failed"


def test_build_only_sees_the_directions_images_and_keeps_its_logo() -> None:
    cap = fake_capture()
    dirn = {"logo": "img-1", "hero_image": None, "story_image": None, "gallery": [],
            "colors": {"primary": "#f4d21f", "secondary": None, "tertiary": None}}
    pool = runner.picked(cap, dirn)
    assert [c.id for c in pool.images] == ["img-1"]
    assert len(cap.images) == 2  # the capture itself is untouched
    site = builder.resolve(model_site(), pool, {"https://example.com/team"})
    assert site["hero"]["image"] is None  # img-2 was not picked, so it can't be placed
    site["brand"]["logo"] = None  # a revision that dropped the logo
    pinned = runner._pin_brand(builder.Built(site, {}), dirn, pool)
    assert pinned.site["brand"]["logo"]["src"] == "https://store.test/p/logo.png"
    assert pinned.site["brand"]["colors"]["primary"] == "#f4d21f"
    assert pinned.site["hero"]["image"] is None  # no approved landscape photo to fall back on
    site["hero"]["image"] = dict(pinned.site["brand"]["logo"])  # a build that used the logo as the hero
    assert runner._pin_brand(builder.Built(site, {}), dirn, pool).site["hero"]["image"] is None


def test_a_hero_without_a_photo_takes_an_approved_landscape_photo() -> None:
    cap = fake_capture()
    dirn = {"logo": "img-1", "hero_image": None, "story_image": None, "gallery": ["img-2"],
            "colors": {"primary": "#f4d21f", "secondary": None, "tertiary": None}}
    pool = runner.picked(cap, dirn)
    site = builder.resolve(model_site(), pool, {"https://example.com/team"})
    site["hero"]["image"] = None
    pinned = runner._pin_brand(builder.Built(site, {}), dirn, pool)
    assert pinned.site["hero"]["image"]["src"] == "https://store.test/p/car.jpg"
    SiteContent.model_validate(pinned.site)


def test_an_offer_carries_its_image_and_no_image_is_placed_twice() -> None:
    cap = fake_capture()
    cap.images.append(Candidate("img-3", "https://example.com/livery.jpg", "https://example.com/team", "Car 210", "photo",
                                png((240, 240, 240)), {"src": "https://store.test/p/livery.jpg", "width": 1200, "height": 380}))
    dirn = {"logo": "img-1", "hero_image": "img-2", "story_image": None, "gallery": ["img-3"],
            "colors": {"primary": "#f4d21f", "secondary": None, "tertiary": None}}
    pool = runner.picked(cap, dirn)
    raw = model_site()
    raw["sections"][0]["items"][0]["image"] = "img-3"
    raw["sections"][0]["items"][1]["image"] = "img-2"  # the hero photo again
    raw["sections"][3]["images"] = ["img-3"]  # the offer's image again, further down
    site = builder.resolve(raw, pool, {"https://example.com/team"})
    pinned = runner._pin_brand(builder.Built(site, {}), dirn, pool).site
    # The hero photo leaves card 2, so no card keeps an image and the livery stays in the media row.
    assert all(i["image"] is None for i in pinned["sections"][0]["items"])
    assert [i["src"] for i in pinned["sections"][3]["images"]] == ["https://store.test/p/livery.jpg"]
    SiteContent.model_validate(pinned)

    raw = model_site()
    for item in raw["sections"][0]["items"]:
        item["image"] = "img-3"
    raw["sections"][3]["images"] = []
    site = builder.resolve(raw, pool, {"https://example.com/team"})
    pinned = runner._pin_brand(builder.Built(site, {}), dirn, pool).site
    # Every card had one, but the same image twice is not allowed: the first card keeps it, so the row
    # is uneven again and the images go.
    items = pinned["sections"][0]["items"]
    assert len(items) < 2 or all(i["image"] is None for i in items)


def test_a_drawing_on_white_is_never_the_hero() -> None:
    drawing = Image.new("RGB", (1200, 380), (255, 255, 255))
    drawing.paste((20, 20, 20), (200, 120, 1000, 300))  # a car side view on a white ground
    out = io.BytesIO()
    drawing.save(out, "JPEG", quality=90)
    assert media.is_drawing(out.getvalue())
    assert not media.is_drawing(png((200, 30, 30)))

    cap = fake_capture()
    cap.images.append(Candidate("img-3", "https://example.com/livery.jpg", "https://example.com/team", "Livery", "drawing",
                                out.getvalue(), {"src": "https://store.test/p/livery.jpg", "width": 1500, "height": 475}))
    dirn = {"logo": "img-1", "hero_image": "img-3", "story_image": None, "gallery": ["img-2"],
            "colors": {"primary": "#f4d21f", "secondary": None, "tertiary": None}}
    pool = runner.picked(cap, dirn)
    raw = model_site()
    raw["hero"]["image"] = "img-3"
    site = builder.resolve(raw, pool, {"https://example.com/team"})
    pinned = runner._pin_brand(builder.Built(site, {}), dirn, pool).site
    assert pinned["hero"]["image"]["src"] == "https://store.test/p/car.jpg"  # the approved photo instead


def test_a_cut_out_drawing_counts_as_a_drawing() -> None:
    cut = Image.new("RGBA", (1200, 380), (0, 0, 0, 0))  # transparent ground, not black
    cut.paste((20, 20, 20, 255), (200, 120, 1000, 300))
    out = io.BytesIO()
    cut.save(out, "PNG")
    assert media.is_drawing(out.getvalue())


def test_approved_images_the_build_left_out_are_placed() -> None:
    cap = fake_capture()
    cap.images += [
        Candidate("img-3", "https://example.com/p.jpg", "https://example.com/team", "Portrait", "photo", png((90, 90, 90)),
                  {"src": "https://store.test/p/portrait.jpg", "width": 650, "height": 980}),
        Candidate("img-4", "https://example.com/l.png", "https://example.com/team", "Livery", "drawing", png((250, 250, 250)),
                  {"src": "https://store.test/p/livery.png", "width": 1200, "height": 380}),
    ]
    dirn = {"logo": "img-1", "hero_image": "img-2", "story_image": None, "gallery": ["img-4", "img-3"],
            "colors": {"primary": "#f4d21f", "secondary": None, "tertiary": None}}
    pool = runner.picked(cap, dirn)
    raw = model_site()
    raw["sections"][1]["image"] = None
    raw["sections"][3]["images"] = []
    site = builder.resolve(raw, pool, {"https://example.com/team"})
    pinned = runner._pin_brand(builder.Built(site, {}), dirn, pool).site
    assert pinned["sections"][1]["image"]["src"] == "https://store.test/p/portrait.jpg"  # a photo, not the drawing
    assert [i["src"] for i in pinned["sections"][3]["images"]] == ["https://store.test/p/livery.png"]
    assert pinned["hero"]["image"]["src"] == "https://store.test/p/car.jpg"  # nothing placed twice
    SiteContent.model_validate(pinned)


def test_a_logo_captured_as_a_photo_is_stored_again_as_a_cut_out_logo() -> None:
    img = Image.new("RGB", (90, 90), (9, 9, 9))
    img.paste((244, 210, 31), (20, 30, 70, 60))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=95)
    cap = fake_capture()
    cap.images.append(Candidate("img-3", "https://example.com/mark.jpg", "https://example.com/team", "Mark", "photo",
                                out.getvalue(), {"src": "https://store.test/p/mark.jpg", "width": 90, "height": 90}))

    class FakeBucket:
        def put(self, enc: media.Encoded, stem: str) -> dict[str, Any]:
            assert enc.content_type == "image/png" and stem == "logo"
            return {"src": "https://store.test/p/mark.png", "width": enc.width, "height": enc.height}

    dirn = {"logo": "img-3", "hero_image": None, "story_image": None, "gallery": []}
    cut = runner.cut_logo(cap, dirn, FakeBucket())
    mark = next(c for c in cut.images if c.id == "img-3")
    assert mark.kind == "logo" and mark.stored["src"] == "https://store.test/p/mark.png"
    assert runner.cut_logo(cap, {**dirn, "logo": "img-1"}, FakeBucket()) is cap  # a real logo is left alone


def test_logos_never_fill_section_images_and_the_hero_photo_is_not_repeated() -> None:
    cap = fake_capture()
    dirn = {"logo": "img-1", "hero_image": "img-2", "story_image": None, "gallery": [],
            "colors": {"primary": "#f4d21f", "secondary": None, "tertiary": None}}
    pool = runner.picked(cap, dirn)
    raw = model_site()
    raw["sections"][1]["image"] = "img-2"  # the hero photo again, in the story
    raw["sections"][3]["images"] = ["img-1", "img-2"]  # the logo as a media image
    site = builder.resolve(raw, pool, {"https://example.com/team"})
    pinned = runner._pin_brand(builder.Built(site, {}), dirn, pool).site
    assert pinned["hero"]["image"]["src"] == "https://store.test/p/car.jpg"
    assert pinned["sections"][1]["image"] is None
    assert pinned["sections"][3]["images"] == []
    SiteContent.model_validate(pinned)


def test_design_choices_are_cleaned_to_known_values() -> None:
    assert builder.clean_design({"ground": "dark", "type": "condensed", "shape": "nope", "hero": "split"}) == {
        "ground": "dark", "type": "condensed", "shape": "soft", "hero": "split", "headings": "normal"}
    assert builder.clean_design(None)["ground"] == "light"


def test_the_prompts_never_ask_for_launch_controls_own_look() -> None:
    for prompt in (builder.DIRECTION_SYSTEM, reviewer.REVIEW_SYSTEM):
        assert "Sora" not in prompt and "house standard" not in prompt and "Concept by Launch Control" not in prompt


@pytest.fixture(autouse=True)
def _no_sharpen_tool(monkeypatch: pytest.MonkeyPatch) -> None:
    """Tests never run the real upscaler, even on a machine that has it."""
    monkeypatch.setenv("PROPOSAL_SHARPEN_BIN", "/nonexistent/sharpen")


def test_a_failed_check_becomes_a_defect_and_blocks_the_pass() -> None:
    checks = {"views": {"phone": {"overflow": 12, "broken": [], "soft": ["hero: file 800px fills 1500px"], "gap": 0, "errors": []},
                        "desktop": {"overflow": 0, "broken": [], "soft": [], "gap": 100, "errors": []}}}
    result = reviewer.with_qa({"score": 9.2, "summary": "fine", "defects": [], "strengths": []}, checks)
    assert result["score"] < reviewer.PASS_SCORE
    assert [d["area"] for d in result["defects"]] == ["phone", "images"]


def test_clean_checks_leave_the_score_alone() -> None:
    clean = {"views": {"desktop": {"overflow": 0, "broken": [], "soft": [], "gap": 80, "errors": []}}}
    assert reviewer.with_qa({"score": 8.4, "summary": "", "defects": []}, clean)["score"] == 8.4
    assert reviewer.with_qa({"score": 8.4, "summary": "", "defects": []}, None)["score"] == 8.4


def test_without_the_tool_no_photo_is_touched() -> None:
    cap = fake_capture()
    same, count = runner.sharpen_photos(cap, {"hero_image": cap.images[0].id, "gallery": []}, bucket=None)
    assert count == 0 and same is cap


def test_a_page_that_cannot_be_measured_does_not_pass() -> None:
    result = reviewer.with_qa({"score": 9.0, "summary": "", "defects": []}, reviewer.qa_unavailable("TimeoutError: 60s"))
    assert result["score"] < reviewer.PASS_SCORE and result["defects"][0]["area"] == "page"


def test_failed_checks_are_named_for_the_lead_page() -> None:
    assert reviewer.failed_checks({"overflow": 4, "broken": [], "soft": ["x"], "gap": 900, "errors": []}) == ["overflow", "soft", "gap"]


# ---- photo search: the full-size file behind a thumbnail, and the photos inside a collage ----

def _noise(size: tuple[int, int], seed: int, base: tuple[int, int, int]) -> "Image.Image":
    """A stand-in photo: a colour that drifts across the frame, with grain."""
    import random

    from PIL import Image

    rnd = random.Random(seed)
    w, h = size
    img = Image.new("RGB", size)
    img.putdata([tuple(max(0, min(255, c + (x * 90 // w) - (y * 70 // h) + rnd.randint(-12, 12))) for c in base)
                 for y in range(h) for x in range(w)])
    return img


def _jpeg(img: "Image.Image") -> bytes:
    import io

    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=92)
    return buf.getvalue()


def test_split_panels_cuts_a_collage_into_its_photos_and_drops_the_logo_panel():
    import io

    from PIL import Image

    from leadgen.proposal import media

    collage = Image.new("RGB", (1600, 1200), (0, 0, 0))
    collage.paste(Image.new("RGB", (1400, 480), (245, 209, 48)), (100, 60))  # a flat logo panel on the frame
    collage.paste(_noise((800, 560), 1, (150, 150, 150)), (0, 640))  # two photos that touch, no gutter
    collage.paste(_noise((800, 560), 2, (30, 60, 110)), (800, 640))
    panels = [Image.open(io.BytesIO(p)).size for p in media.split_panels(_jpeg(collage))]
    assert len(panels) == 2
    assert all(780 <= w <= 800 and 540 <= h <= 560 for w, h in panels)


def test_split_panels_leaves_a_single_photo_alone():
    from PIL import Image

    from leadgen.proposal import media

    assert media.split_panels(_jpeg(_noise((900, 600), 3, (120, 130, 90)))) == []
    # A flat band across a photo (a dark shirt, a clear sky) is not a frame: it does not reach an edge.
    banded = _noise((900, 600), 4, (120, 130, 90))
    banded.paste(Image.new("RGB", (900, 120), (10, 10, 10)), (0, 240))
    assert media.split_panels(_jpeg(banded)) == []
    assert media.split_panels(b"not an image") == []


def test_image_candidates_judge_a_photo_by_its_real_file():
    from leadgen.proposal import capture

    cdn = "https://images.squarespace-cdn.com/content/v1/a/b/still"
    data = {
        "imgs": [
            # A lazy gallery thumbnail: 500x281 on the page, the real file is 1920x1080.
            {"src": cdn, "full": cdn, "alt": "still", "w": 1920, "h": 1080, "rw": 400, "top": 900, "logo": False},
            {"src": "/small.jpg", "full": "", "alt": "", "w": 320, "h": 200, "rw": 320, "top": 100, "logo": False},
            {"src": "/a.png", "full": "", "alt": "logo", "w": 200, "h": 80, "rw": 200, "top": 0, "logo": True},
            {"src": "/b.png", "full": "", "alt": "logo", "w": 200, "h": 80, "rw": 200, "top": 0, "logo": True},
            {"src": "/c.png", "full": "", "alt": "logo", "w": 200, "h": 80, "rw": 200, "top": 0, "logo": True},
        ],
        "loose": ["/bg/hero.jpg"],
        "icons": ["/i1.png", "/i2.png"],
    }
    got = capture._image_candidates(data, "https://example.com/work")
    photos = [u for u, _, kind in got if kind == "photo"]
    assert photos == [cdn + "?format=2500w", "https://example.com/bg/hero.jpg"]
    assert sum(kind == "logo" for _, _, kind in got) == 3  # two page logos and one icon, so photos keep their slots
    assert capture.full_size("https://example.com/p.jpg?w=200") == "https://example.com/p.jpg?w=200"


def test_fetch_never_reaches_a_private_address(monkeypatch):
    import httpx

    assert media.public_url("http://127.0.0.1/x.jpg") is False
    assert media.public_url("http://169.254.169.254/latest/meta-data") is False
    assert media.public_url("http://10.0.0.5/x.jpg") is False
    assert media.public_url("file:///etc/passwd") is False
    assert media.public_url("ftp://example.com/x.jpg") is False

    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        if request.url.path == "/hop":
            return httpx.Response(302, headers={"location": "http://127.0.0.1/secret"})
        if request.url.path == "/big":
            return httpx.Response(200, content=b"x" * 5000)
        return httpx.Response(200, content=b"ok")

    monkeypatch.setattr(media, "public_url", lambda url: "127.0.0.1" not in url)
    with httpx.Client(transport=httpx.MockTransport(handler)) as client:
        assert media.fetch_bytes(client, "https://example.com/a.jpg") == b"ok"
        assert media.fetch_bytes(client, "https://example.com/hop") is None  # a redirect to loopback is not followed
        assert media.fetch_bytes(client, "https://example.com/big", max_bytes=1000) is None
    assert not any("127.0.0.1" in c for c in calls)
