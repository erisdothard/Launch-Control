from __future__ import annotations

from leadgen import sales_lab


def msg(lead: str, direction: str, at: str, **kw: object) -> dict[str, object]:
    base = {"lead_id": lead, "direction": direction, "status": "sent" if direction == "out" else "received",
            "from_address": "maxwell@golaunchcontrol.com" if direction == "out" else f"x@{lead}.com",
            "subject": "Hello" if direction == "out" else "Re: Hello", "body_text": "Hi there, short note.",
            "created_at": at, "campaign_id": None, "reply_category": None}
    base.update(kw)
    return base


def data() -> dict[str, list[dict[str, object]]]:
    return {
        "leads": [
            {"id": "a", "business_name": "A", "email": "owner@a.com", "segment": "Karting", "source": "lead-gen", "status": "contacted"},
            {"id": "b", "business_name": "B", "email": "info@b.com", "segment": "Karting", "source": "lead-gen", "status": "contacted"},
            {"id": "c", "business_name": "C", "email": "c@crown.com", "segment": None, "source": "Explee reply", "status": "meeting"},
            {"id": "d", "business_name": "D", "email": "d@gmail.com", "segment": "Track day", "source": "lead-gen", "status": "new"},
        ],
        "email_messages": [
            msg("a", "out", "2026-11-05T10:00:00", body_text="word " * 150 + "\nhttps://golaunchcontrol.com"),
            msg("a", "in", "2026-11-06T10:00:00", reply_category="not_interested"),
            msg("b", "out", "2026-11-05T10:01:00"),
            msg("b", "in", "2026-11-05T11:00:00", subject="Automatic reply: away"),
            msg("b", "in", "2026-11-05T11:05:00", subject="Undeliverable: Hello"),
            msg("c", "out", "2026-11-27T10:00:00", from_address="mb@igniteemberhq.com",
                body_text="Thanks Curtis.\n\nOn Thu, Nov 26, 2026, Maxwell wrote:\n> " + "old " * 300),
            msg("c", "in", "2026-11-27T12:00:00", reply_category="interested"),
            # d was never emailed: not a row.
        ],
        "calendar_events": [],
        "deals": [{"from_lead_id": "c", "stage": "inquiry"}],
    }


def test_rows_classify_each_lead() -> None:
    rows = {r["lead_id"]: r for r in sales_lab.lead_rows(data())}
    assert set(rows) == {"a", "b", "c"}
    a, b, c = rows["a"], rows["b"], rows["c"]
    assert (a["address_type"], a["length"], a["link"], a["replied"], a["positive"]) == \
        ("named person", "over 125 words", "link in first email", True, False)
    # An auto-reply and a bounce are not replies.
    assert (b["address_type"], b["replied"]) == ("generic inbox", False)
    # Quoted history doesn't count toward length; Explee is its own channel; a deal makes it positive.
    assert (c["channel"], c["length"], c["positive"], c["meeting"], c["deal"]) == \
        ("Explee (separate domains)", "under 80 words", True, True, True)
    assert a["batch_size"] == "1-10 that day"


def test_cuts_carry_n_and_flag_small_groups() -> None:
    report = sales_lab.analyze(data())
    assert report["total"]["leads"] == 3 and report["total"]["replied"] == 2
    crm = report["cuts"]["channel"]["CRM (golaunchcontrol.com)"]
    assert (crm["leads"], crm["replied"], crm["too_small"]) == (2, 1, True)
    lo, hi = crm["reply_rate_95"]
    assert 0 < lo < 0.5 < hi < 1
    assert "| Explee (separate domains) (too small) | 1 | 1 |" in sales_lab.markdown(report)


def test_address_type() -> None:
    assert sales_lab.address_type("Bookings@x.com") == "generic inbox"
    assert sales_lab.address_type("info2@x.com") == "generic inbox"
    assert sales_lab.address_type("joe@yahoo.com") == "personal mailbox"
    assert sales_lab.address_type("joe@x.com") == "named person"
    assert sales_lab.address_type(None) == "none"


def test_wilson_bounds() -> None:
    assert sales_lab.wilson(0, 0) == (0.0, 0.0)
    lo, hi = sales_lab.wilson(0, 100)
    assert lo == 0.0 and 0 < hi < 0.05
