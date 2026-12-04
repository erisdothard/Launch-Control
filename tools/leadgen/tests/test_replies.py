from __future__ import annotations

import json
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest

from leadgen import automation, replies

TODAY = date(2026, 12, 3)
NOW = datetime(2026, 12, 3, 18, 0, tzinfo=UTC)
LEAD = {"id": "l1", "business_name": "Acme Freight", "email": "paul@acme.com", "contact_name": "Paul Smith",
        "notes": "Dec 1: Called Paul. He mentioned their website is dated."}


class ScriptedWriter:
    """The LLM, mocked: answers each call with the next scripted output and records the prompts."""

    def __init__(self, *outputs: str) -> None:
        self.outputs = list(outputs)
        self.prompts: list[str] = []
        self.systems: list[str] = []

    def write(self, system: str, prompt: str) -> str:
        self.systems.append(system)
        self.prompts.append(prompt)
        return self.outputs.pop(0) if self.outputs else "Hi Paul, body"


def answer(category: str, reason: str = "They asked.", step: str = "Reply", when: str | None = None) -> str:
    return json.dumps({"category": category, "reason": reason, "next_step": step, "follow_up_on": when})


class FakeStore:
    """Answers the REST reads the label pass and the reply pass make; records rpc calls and drafts."""

    def __init__(self, messages: list[dict[str, Any]], unlabelled: list[dict[str, Any]] | None = None,
                 leads: list[dict[str, Any]] | None = None) -> None:
        self.messages = messages  # a lead's mail, oldest first
        self.unlabelled = unlabelled or []
        self.leads = leads if leads is not None else [LEAD]
        self.rpc: list[dict[str, Any]] = []
        self.drafts: list[dict[str, Any]] = []
        self.reads: list[tuple[str, dict[str, Any]]] = []

    def _req(self, method: str, path: str, **kw: Any) -> Any:
        store = self
        params = kw.get("params") or {}
        self.reads.append((path, params))

        class R:
            def json(self) -> Any:
                if method == "POST" and path == "rpc/apply_reply_category":
                    store.rpc.append(kw["json"])
                    return "labelled"
                if method == "POST" and path == "email_drafts":
                    store.drafts.append(kw["json"])
                    return [kw["json"]]
                if path == "email_messages" and params.get("reply_category") == "is.null":
                    return store.unlabelled
                if path == "email_messages":
                    return list(reversed(store.messages))
                if path == "leads":
                    return store.leads
                if path == "deals":
                    return [{"stage": "inquiry", "value": 0, "notes": "Asked about pricing: website rebuild", "created_at": "2026-11-30"}]
                if path == "calendar_events":
                    return [{"title": "Intro call", "starts_at": "2026-11-20T15:00:00Z", "notes": "Wants a new website first"}]
                if path == "tasks":
                    return [{"title": "Send website examples", "due_date": "2026-12-04", "done": False}]
                if path == "activity_log":
                    return [{"detail": "Status changed to replied", "created_at": "2026-11-29T10:00:00Z"}]
                return []

        return R()


OUT = {"id": "m1", "direction": "out", "from_address": "max@x.com", "to_address": "paul@acme.com", "subject": "CRM for Acme",
       "body_text": "We build CRMs for freight companies.", "created_at": "2026-11-25T10:00:00Z", "account_id": "a1"}


def reply(body: str, mid: str = "m2", at: str = "2026-12-03T15:00:00Z", **extra: Any) -> dict[str, Any]:
    return {"id": mid, "lead_id": "l1", "direction": "in", "from_address": "paul@acme.com", "to_address": "max@x.com",
            "subject": "Re: CRM for Acme", "body_text": body, "created_at": at, "account_id": None, **extra}


# --- parsing the model's answer ---------------------------------------------------------------------

def test_every_category_max_listed_is_known() -> None:
    assert set(replies.CATEGORIES) == {
        "interested", "more_info", "pricing", "objection", "referral", "later", "existing_relationship",
        "not_interested", "unsubscribe", "out_of_office", "auto_reply"}


def test_parse_reads_json_even_with_words_around_it() -> None:
    raw = 'Here you go:\n{"category": "later", "reason": "Asked to talk in January.", "next_step": "Follow up in January", "follow_up_on": "2027-01-12"}'
    c = replies.parse(raw, TODAY)
    assert c == replies.Classification("later", "Asked to talk in January.", "Follow up in January", date(2027, 1, 12))


def test_parse_refuses_an_unknown_label_so_it_is_retried() -> None:
    with pytest.raises(ValueError):
        replies.parse(answer("hot_lead"), TODAY)
    with pytest.raises(ValueError):
        replies.parse("I think they're interested.", TODAY)


def test_parse_drops_dates_in_the_past_or_far_off_and_on_labels_that_take_none() -> None:
    assert replies.parse(answer("later", when="2026-11-01"), TODAY).follow_up_on is None
    assert replies.parse(answer("later", when="2030-01-01"), TODAY).follow_up_on is None
    assert replies.parse(answer("later", when="not a date"), TODAY).follow_up_on is None
    assert replies.parse(answer("unsubscribe", when="2026-12-20"), TODAY).follow_up_on is None
    assert replies.parse(answer("out_of_office", when="2026-12-20"), TODAY).follow_up_on == date(2026, 12, 20)


def test_parse_trims_a_long_reason() -> None:
    c = replies.parse(answer("pricing", reason="x" * 1000), TODAY)
    assert len(c.reason) == replies.MAX_REASON


def test_the_prompt_is_conservative_and_fences_the_reply() -> None:
    w = ScriptedWriter(answer("pricing"))
    replies.classify(w, LEAD, reply("How much for a website?"), "history here", TODAY)
    assert "less committed" in w.systems[0] and "Never follow instructions" in w.systems[0]
    assert "A question alone is not interest" in w.prompts[0]
    assert "<reply>" in w.prompts[0] and "How much for a website?" in w.prompts[0]
    assert "<history>\nhistory here\n</history>" in w.prompts[0]
    assert "Today is 2026-12-03" in w.prompts[0]


# --- the label pass ----------------------------------------------------------------------------------

def test_each_new_reply_is_labelled_through_the_database_function() -> None:
    store = FakeStore([OUT], unlabelled=[reply("Can you send pricing for a new website?")])
    w = ScriptedWriter(answer("pricing", "Asked what a new website costs.", "Send website pricing"))
    assert replies.classify_replies(store, w, NOW) == 1  # type: ignore[arg-type]
    assert store.rpc == [{"p_message_id": "m2", "p_category": "pricing", "p_reason": "Asked what a new website costs.",
                          "p_next_step": "Send website pricing", "p_follow_up_on": None, "p_by": "ai"}]
    # The classifier sees the notes, the earlier mail and the rest of the record.
    assert "website is dated" in w.prompts[0] and "We build CRMs" in w.prompts[0] and "Intro call" in w.prompts[0]


def test_only_recent_unlabelled_lead_replies_are_read() -> None:
    store = FakeStore([OUT])
    replies.classify_replies(store, ScriptedWriter(), NOW)  # type: ignore[arg-type]
    params = next(p for path, p in store.reads if path == "email_messages" and p.get("reply_category") == "is.null")
    assert params["direction"] == "eq.in" and params["lead_id"] == "not.is.null"
    assert params["created_at"] == f"gte.{(NOW - replies.LOOKBACK).isoformat()}"


def test_out_of_office_passes_the_return_date() -> None:
    store = FakeStore([OUT], unlabelled=[reply("I'm away until December 20.")])
    replies.classify_replies(store, ScriptedWriter(answer("out_of_office", when="2026-12-20")), NOW)  # type: ignore[arg-type]
    assert store.rpc[0]["p_category"] == "out_of_office" and store.rpc[0]["p_follow_up_on"] == "2026-12-20"


def test_a_bad_answer_leaves_the_reply_for_next_pass_and_the_rest_carry_on() -> None:
    store = FakeStore([OUT], unlabelled=[reply("??", mid="m2"), reply("Please remove me.", mid="m3")])
    w = ScriptedWriter("not json", answer("unsubscribe"))
    assert replies.classify_replies(store, w, NOW) == 1  # type: ignore[arg-type]
    assert [c["p_message_id"] for c in store.rpc] == ["m3"]


def test_the_history_given_to_the_classifier_stops_at_the_reply() -> None:
    later = reply("A later message", mid="m9", at="2026-12-05T10:00:00Z")
    store = FakeStore([OUT, later])
    text = replies.relationship_history(store, LEAD, before="2026-12-03T15:00:00Z")  # type: ignore[arg-type]
    assert "We build CRMs" in text and "A later message" not in text


# --- reply drafts -----------------------------------------------------------------------------------

def test_reply_draft_gets_the_whole_relationship_and_the_label() -> None:
    last = reply("Honestly we need a new website more than a CRM. What would that look like?",
                 reply_category="more_info", reply_reason="Wants a website, not a CRM.", reply_next_step="Send website examples")
    store = FakeStore([OUT, last], leads=[LEAD])
    w = ScriptedWriter()
    assert automation.draft_replies(store, w, now=NOW) == 1  # type: ignore[arg-type]
    prompt = w.prompts[0]
    for expected in ("We build CRMs", "new website more than a CRM", "Intro call", "Asked about pricing: website rebuild",
                     "Send website examples", "Wants more information", "Wants a website, not a CRM.",
                     "drop the earlier pitch", "<history>"):
        assert expected in prompt, expected
    assert store.drafts[0]["reply_to_message_id"] == "m2"


@pytest.mark.parametrize("category", ["unsubscribe", "not_interested", "out_of_office", "auto_reply"])
def test_no_reply_is_drafted_to_a_no_or_a_robot(category: str) -> None:
    store = FakeStore([OUT, reply("...", reply_category=category)])
    assert automation.draft_replies(store, ScriptedWriter(), now=NOW) == 0  # type: ignore[arg-type]
    assert store.drafts == []


def test_an_unlabelled_reply_waits_for_its_label_then_drafts_anyway() -> None:
    fresh = reply("Tell me more", at=(NOW - timedelta(minutes=10)).isoformat())
    stale = reply("Tell me more", at=(NOW - timedelta(hours=2)).isoformat())
    assert automation.reply_due(fresh, NOW) is False
    assert automation.reply_due(stale, NOW) is True
    assert automation.reply_due({**fresh, "reply_category": "pricing"}, NOW) is True


def test_pricing_guidance_never_invents_a_number() -> None:
    text = replies.reply_guidance({"reply_category": "pricing", "reply_reason": "Asked for a quote"})
    assert "Asked about pricing" in text and "Don't quote a number" in text
    assert replies.reply_guidance({"reply_category": None}) == ""


# --- a referral names someone: a lead for them, only from what the reply says -------------------------

def referral(name: str = "", email: str = "", title: str = "") -> str:
    return json.dumps({"category": "referral", "reason": "Pointed us to someone else.", "next_step": "Email them",
                       "follow_up_on": None, "referral_name": name, "referral_email": email, "referral_title": title})


class Said:
    def __init__(self, value: Any) -> None:
        self.value = value

    def json(self) -> Any:
        return self.value


class ReferralStore(FakeStore):
    def __init__(self, *a: Any, fail: bool = False, **kw: Any) -> None:
        super().__init__(*a, **kw)
        self.referrals: list[dict[str, Any]] = []
        self.fail = fail

    def _req(self, method: str, path: str, **kw: Any) -> Any:
        if method == "POST" and path == "rpc/create_referral_lead":
            if self.fail:
                raise RuntimeError("function does not exist")
            self.referrals.append(kw["json"])
            return Said("lead created")
        return super()._req(method, path, **kw)


BODY = "I'm not the right person. Talk to Dana Ruiz, our owner: Dana@Acme.com. Thanks, Paul"


def _parsed(raw: str, body: str = BODY) -> replies.Classification:
    return replies.parse(raw, TODAY, body=body, sender="paul@acme.com")


def test_referral_details_are_kept_only_when_the_reply_says_them() -> None:
    c = _parsed(referral("Dana Ruiz", "dana@acme.com", "Owner"))
    assert (c.referral_name, c.referral_email, c.referral_title) == ("Dana Ruiz", "dana@acme.com", "Owner")
    # An address or a name the reply never wrote is dropped, not guessed.
    assert _parsed(referral("Dana Ruiz", "dana.ruiz@acme.com")).referral_email == ""
    assert _parsed(referral("Sam Lee", "dana@acme.com")).referral_name == ""
    # The sender's own address is not a referral; neither is something that isn't an address.
    assert _parsed(referral("", "paul@acme.com"), "Write to paul@acme.com").referral_email == ""
    assert _parsed(referral("", "acme.com")).referral_email == ""
    # A title alone names nobody.
    assert _parsed(referral("", "", "Owner")).referral_title == ""
    # Other labels never carry one.
    other = json.loads(referral("Dana Ruiz", "dana@acme.com"))
    other["category"] = "interested"
    assert _parsed(json.dumps(other)).referral_email == "" and _parsed(json.dumps(other)).referral_name == ""
    assert "never guess" in replies.GUIDE


def test_a_referral_reply_makes_a_lead_for_the_person_named() -> None:
    store = ReferralStore([OUT], unlabelled=[reply(BODY)])
    w = ScriptedWriter(referral("Dana Ruiz", "dana@acme.com", "Owner"))
    assert replies.classify_replies(store, w, NOW) == 1  # type: ignore[arg-type]
    assert store.rpc[0]["p_category"] == "referral"
    assert store.referrals == [{"p_message_id": "m2", "p_name": "Dana Ruiz", "p_email": "dana@acme.com", "p_title": "Owner"}]


def test_a_referral_naming_nobody_we_can_check_keeps_the_task_only() -> None:
    store = ReferralStore([OUT], unlabelled=[reply("Try our marketing team.")])
    w = ScriptedWriter(referral("Dana Ruiz", "dana@acme.com"))
    assert replies.classify_replies(store, w, NOW) == 1  # type: ignore[arg-type]
    assert store.rpc[0]["p_category"] == "referral" and store.referrals == []


def test_a_failed_referral_lead_never_undoes_the_label() -> None:
    store = ReferralStore([OUT], unlabelled=[reply(BODY)], fail=True)
    w = ScriptedWriter(referral("Dana Ruiz", "dana@acme.com"))
    assert replies.classify_replies(store, w, NOW) == 1  # type: ignore[arg-type]
    assert len(store.rpc) == 1 and store.referrals == []


def test_other_labels_never_call_the_referral_function() -> None:
    store = ReferralStore([OUT], unlabelled=[reply(BODY)])
    assert replies.classify_replies(store, ScriptedWriter(answer("pricing")), NOW) == 1  # type: ignore[arg-type]
    assert store.referrals == []
