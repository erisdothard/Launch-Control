from __future__ import annotations

import json
from datetime import UTC, datetime
from typing import Any

from leadgen import outlook_sync


def test_reply_text_drops_outlook_quote_block() -> None:
    text = "Tuesday works.\n\nFrom: Launch Control <maxwell@golaunchcontrol.com>\nSent: Monday\nTo: Paul\n\nHi Paul"
    assert outlook_sync.reply_text(text) == "Tuesday works."


class FakeResp:
    def __init__(self, body: dict[str, Any], status: int = 200) -> None:
        self._body, self.status_code = body, status

    def json(self) -> dict[str, Any]:
        return self._body

    def raise_for_status(self) -> None:
        return None


def msg(mid: str, conv: str, sender: str, to: str, body: str, header: str, **extra: Any) -> dict[str, Any]:
    return {"id": mid, "conversationId": conv, "internetMessageId": header, "subject": "Re: hello",
            "from": {"emailAddress": {"address": sender, "name": extra.pop("name", sender)}},
            "toRecipients": [{"emailAddress": {"address": to}}],
            "body": {"content": body}, "receivedDateTime": "2026-10-19T20:00:00Z", "isDraft": False, **extra}


class FakeGraph:
    def __init__(self) -> None:
        self.urls: list[str] = []

    def refresh(self, refresh: str, scope: str = "Mail.ReadWrite") -> dict[str, Any]:
        return {"access_token": "tok", "refresh_token": "rotated"}

    def get(self, token: str, url: str) -> FakeResp:
        self.urls.append(url)
        if "/attachments" in url:
            return FakeResp({"value": [
                {"id": "att-1", "name": "menu.pdf", "size": 2048, "contentType": "application/pdf", "isInline": False},
                {"id": "att-2", "name": "logo.png", "size": 90, "contentType": "image/png", "isInline": True},
            ]})
        if "/inbox/" in url:
            return FakeResp({"value": [
                msg("in-1", "c-crm", "paul@sebring.com", "maxwell@golaunchcontrol.com", "Yes!\n\nFrom: Max\nSent: x", "<a@s>"),
                msg("in-2", "c-x", "newsletter@shop.com", "maxwell@golaunchcontrol.com", "buy", "<b@s>", name="Shop News",
                    isRead=True, hasAttachments=True, ccRecipients=[{"emailAddress": {"address": "Eris@golaunchcontrol.com"}}]),
                msg("in-3", "c-new", "doug@zfever.com", "eris@golaunchcontrol.com", "Call me", "<c@s>"),
            ], "@odata.deltaLink": "inbox-delta-2"})
        return FakeResp({"value": [
            msg("sent-1", "c-crm", "maxwell@golaunchcontrol.com", "paul@sebring.com", "Sent from CRM", "<crm@lc>"),
            msg("sent-2", "c-out", "eris@golaunchcontrol.com", "doug@zfever.com", "Sent from Outlook", "<o@lc>"),
        ], "@odata.deltaLink": "sent-delta-2"})


class FakeStore:
    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []
        self.cursor: str | None = None
        self.saved_token: str | None = None

    def mail_refresh_token(self, account_id: str) -> str:
        return "old"

    def save_refresh_token(self, account_id: str, token: str) -> None:
        self.saved_token = token

    def own_addresses(self) -> set[str]:
        return {"maxwell@golaunchcontrol.com", "eris@golaunchcontrol.com"}

    def mailbox_accounts(self, mailbox: str) -> dict[str, str]:
        assert mailbox == "maxwell@golaunchcontrol.com"
        return {"maxwell@golaunchcontrol.com": "acc", "eris@golaunchcontrol.com": "acc-eris"}

    def leads_for_threads(self, threads: list[str]) -> dict[str, str]:
        return {"c-crm": "lead-paul"} if "c-crm" in threads else {}

    def leads_by_emails(self, emails: list[str]) -> dict[str, str]:
        assert "maxwell@golaunchcontrol.com" not in emails
        return {"doug@zfever.com": "lead-doug"} if "doug@zfever.com" in emails else {}

    def known_message_ids(self, headers: list[str]) -> set[str]:
        return {"<crm@lc>"}

    def attach_provider_ids(self, header: str, message_id: str, thread_id: str | None) -> None:
        self.attached = (header, message_id, thread_id)

    def insert_message(self, row: dict[str, Any]) -> int:
        self.rows.append(row)
        return 1

    def set_sync_cursor(self, account_id: str, cursor: str) -> None:
        self.cursor = cursor

    def mark_mailbox_reconnect(self, account_id: str) -> None:
        raise AssertionError("not expected")


def test_sync_stores_every_message_and_skips_crm_sends() -> None:
    store, graph = FakeStore(), FakeGraph()
    account = {"id": "acc", "address": "maxwell@golaunchcontrol.com", "sync_cursor": None}
    n = outlook_sync.sync_account(store, graph, account, now=datetime(2026, 10, 19, tzinfo=UTC))  # type: ignore[arg-type]

    by_id = {r["provider_message_id"]: r for r in store.rows}
    assert n == 4 and set(by_id) == {"in-1", "in-2", "in-3", "sent-2"}
    assert store.attached == ("<crm@lc>", "sent-1", "c-crm")
    assert by_id["in-1"]["lead_id"] == "lead-paul" and by_id["in-1"]["body_text"] == "Yes!"
    assert by_id["in-3"]["direction"] == "in" and by_id["in-3"]["lead_id"] == "lead-doug"
    assert by_id["sent-2"]["direction"] == "out" and by_id["sent-2"]["lead_id"] == "lead-doug"
    assert json.loads(store.cursor or "{}") == {"v": 2, "inbox": "inbox-delta-2", "sentitems": "sent-delta-2",
                                                "bounce:inbox": "inbox-delta-2", "bounce:junkemail": "sent-delta-2"}
    assert store.saved_token == "rotated"
    assert "receivedDateTime+ge+2026-09-19T00:00:00Z" in graph.urls[0]


def test_mail_that_isnt_a_leads_is_stored_with_no_lead() -> None:
    store, graph = FakeStore(), FakeGraph()
    outlook_sync.sync_account(store, graph, {"id": "acc", "address": "maxwell@golaunchcontrol.com", "sync_cursor": None})  # type: ignore[arg-type]
    row = next(r for r in store.rows if r["provider_message_id"] == "in-2")
    assert row["lead_id"] is None
    assert row["folder"] == "inbox" and row["conversation_id"] == "c-x"
    assert row["from_name"] == "Shop News" and row["cc_address"] == "eris@golaunchcontrol.com"
    # Read in Outlook already, so it doesn't arrive unread; lead mail always does.
    assert row["read_at"] == "2026-10-19T20:00:00Z"
    assert next(r for r in store.rows if r["provider_message_id"] == "in-1")["read_at"] is None
    # Real attachments only: the inline signature image is skipped, bytes are never fetched.
    assert row["attachments"] == [{"name": "menu.pdf", "size": 2048, "type": "application/pdf", "provider_id": "att-1"}]
    assert sum("/attachments" in u for u in graph.urls) == 1


def test_sent_items_land_in_the_sent_folder_with_every_recipient() -> None:
    rows = outlook_sync.to_rows(
        {"id": "acc"},
        [{**msg("s", "c", "maxwell@golaunchcontrol.com", "a@x.com", "hi", "<h>"), "_folder": "sentitems",
          "toRecipients": [{"emailAddress": {"address": "a@x.com"}}, {"emailAddress": {"address": "b@y.com"}}]}],
        {"maxwell@golaunchcontrol.com"}, {}, {},
    )
    assert rows[0]["folder"] == "sent" and rows[0]["direction"] == "out"
    assert rows[0]["to_address"] == "a@x.com, b@y.com" and rows[0]["from_name"] == ""


def test_old_cursors_are_dropped_once_so_the_lookback_is_walked_again() -> None:
    store, graph = FakeStore(), FakeGraph()
    account = {"id": "acc", "address": "maxwell@golaunchcontrol.com",
               "sync_cursor": json.dumps({"inbox": "https://graph/inbox/d1", "sentitems": "https://graph/sent/d1"})}
    outlook_sync.sync_account(store, graph, account, now=datetime(2026, 10, 19, tzinfo=UTC))  # type: ignore[arg-type]
    assert "receivedDateTime+ge+" in graph.urls[0]


def test_sync_resumes_from_saved_delta_links() -> None:
    store, graph = FakeStore(), FakeGraph()
    account = {"id": "acc", "address": "maxwell@golaunchcontrol.com",
               "sync_cursor": json.dumps({"v": 2, "inbox": "https://graph/inbox/d1", "sentitems": "https://graph/sent/d1",
                                          "bounce:inbox": "https://graph/inbox/b1", "bounce:junkemail": "https://graph/junk/b1"})}
    outlook_sync.sync_account(store, graph, account)  # type: ignore[arg-type]
    assert [u for u in graph.urls if "/attachments" not in u] == [
        "https://graph/inbox/d1", "https://graph/sent/d1", "https://graph/inbox/b1", "https://graph/junk/b1"]


class BounceGraph(FakeGraph):
    """Junk holds one delivery report; nothing else is new."""

    def get(self, token: str, url: str) -> FakeResp:
        self.urls.append(url)
        if "/junkemail/" in url:
            return FakeResp({"value": [{
                "id": "ndr-1", "subject": "Undeliverable: Re: hello", "isDraft": False,
                "from": {"emailAddress": {"address": "postmaster@golaunchcontrol.com"}}, "receivedDateTime": "2026-10-19T00:00:00Z",
                "body": {"content": "Your message to gone@track.com couldn't be delivered.\nStatus code: 550 5.1.1"},
            }], "@odata.deltaLink": "junk-delta-2"})
        return FakeResp({"value": [], "@odata.deltaLink": "same"})


class BounceStore(FakeStore):
    def __init__(self) -> None:
        super().__init__()
        self.suppressed: list[str] = []
        self.marked: list[str] = []

    def sends_to(self, email: str) -> list[dict[str, Any]]:
        return [{"id": "msg-7", "status": "sent", "created_at": "2026-10-18T00:00:00+00:00"}] if email == "gone@track.com" else []

    def suppress_bounce(self, email: str) -> None:
        self.suppressed.append(email)

    def mark_bounced(self, message_id: str, reason: str) -> None:
        self.marked.append(message_id)


def test_a_bounce_notice_in_junk_blocks_the_address_and_is_not_stored() -> None:
    store, graph = BounceStore(), BounceGraph()
    account = {"id": "acc", "address": "maxwell@golaunchcontrol.com", "sync_cursor": None}
    n = outlook_sync.sync_account(store, graph, account, now=datetime(2026, 10, 19, tzinfo=UTC))  # type: ignore[arg-type]
    assert store.suppressed == ["gone@track.com"] and store.marked == ["msg-7"]
    assert n == 0 and store.rows == []
    assert json.loads(store.cursor or "{}")["bounce:junkemail"] == "junk-delta-2"


def test_a_failed_bounce_sweep_keeps_its_place_and_the_mail_sync_still_runs() -> None:
    class Broken(BounceStore):
        def suppress_bounce(self, email: str) -> None:
            raise RuntimeError("database away")

    store, graph = Broken(), BounceGraph()
    account = {"id": "acc", "address": "maxwell@golaunchcontrol.com", "sync_cursor": None}
    outlook_sync.sync_account(store, graph, account, now=datetime(2026, 10, 19, tzinfo=UTC))  # type: ignore[arg-type]
    saved = json.loads(store.cursor or "{}")
    assert "bounce:junkemail" not in saved and saved["inbox"] == "same"


def test_app_only_mode_reads_the_mailbox_as_the_app(monkeypatch):
    # App-only: no stored sign-in is touched; Graph paths address the mailbox, not /me.
    monkeypatch.setenv("MS_APP_MAILBOX", "Maxwell@GoLaunchControl.com")
    assert outlook_sync.me() == f"{outlook_sync.GRAPH}/users/maxwell@golaunchcontrol.com"

    class Graph:
        def app_token(self):
            return "app-token"

    class Store:
        def mail_refresh_token(self, _id):
            raise AssertionError("app-only mode must not read the user's refresh token")

    assert outlook_sync.access_token(Store(), Graph(), {"id": "a", "address": "maxwell@golaunchcontrol.com"}) == "app-token"


def test_user_mode_records_microsofts_reason(monkeypatch):
    monkeypatch.delenv("MS_APP_MAILBOX", raising=False)
    assert outlook_sync.me() == f"{outlook_sync.GRAPH}/me"
    flagged = {}

    class Graph:
        def refresh(self, _rt, scope="Mail.ReadWrite"):
            raise outlook_sync.ReconnectNeeded("AADSTS50076: MFA required")

    class Store:
        def mail_refresh_token(self, _id):
            return "rt"

        def mark_mailbox_reconnect(self, account_id, reason=""):
            flagged[account_id] = reason

    assert outlook_sync.access_token(Store(), Graph(), {"id": "a", "address": "x@y.z"}) is None
    assert flagged == {"a": "AADSTS50076: MFA required"}


def test_rows_are_inserted_oldest_first_across_folders() -> None:
    # A re-walk returns all of the Inbox before Sent Items; the lead trigger must see them in order.
    class Graph(FakeGraph):
        def get(self, token: str, url: str) -> FakeResp:
            if "/inbox/" in url:
                return FakeResp({"value": [msg("in-late", "c", "paul@sebring.com", "maxwell@golaunchcontrol.com", "b", "<l>",
                                                receivedDateTime="2026-10-19T22:00:00Z")], "@odata.deltaLink": "d"})
            return FakeResp({"value": [msg("out-early", "c", "maxwell@golaunchcontrol.com", "paul@sebring.com", "a", "<e>",
                                           receivedDateTime="2026-10-19T09:00:00Z")], "@odata.deltaLink": "d"})

    store = FakeStore()
    outlook_sync.sync_account(store, Graph(), {"id": "acc", "address": "maxwell@golaunchcontrol.com", "sync_cursor": None})  # type: ignore[arg-type]
    assert [r["provider_message_id"] for r in store.rows] == ["out-early", "in-late"]


def test_account_id_follows_the_alias_the_message_used() -> None:
    store, graph = FakeStore(), FakeGraph()
    outlook_sync.sync_account(store, graph, {"id": "acc", "address": "maxwell@golaunchcontrol.com", "sync_cursor": None})  # type: ignore[arg-type]
    by_id = {r["provider_message_id"]: r["account_id"] for r in store.rows}
    assert by_id["in-3"] == "acc-eris"    # inbound to the eris@ alias
    assert by_id["sent-2"] == "acc-eris"  # sent from the eris@ alias
    assert by_id["in-1"] == "acc"         # to the mailbox itself


def test_account_id_uses_cc_then_falls_back_to_the_mailbox() -> None:
    aliases = {"maxwell@golaunchcontrol.com": "acc", "eris@golaunchcontrol.com": "acc-eris"}
    own = set(aliases)
    cc = msg("m1", "c", "x@y.com", "someone@else.com", "hi", "<1>",
             ccRecipients=[{"emailAddress": {"address": "ERIS@golaunchcontrol.com"}}])
    stray = msg("m2", "c", "x@y.com", "someone@else.com", "hi", "<2>")
    rows = outlook_sync.to_rows({"id": "acc"}, [cc, stray], own, {}, {}, aliases)
    assert [r["account_id"] for r in rows] == ["acc-eris", "acc"]


def test_a_message_with_no_received_date_still_gets_a_date() -> None:
    account = {"id": "acc", "address": "maxwell@golaunchcontrol.com"}
    own = {"maxwell@golaunchcontrol.com"}
    sent = msg("x-1", "c", "a@b.com", "maxwell@golaunchcontrol.com", "hi", "<x1>", receivedDateTime=None,
               sentDateTime="2026-11-24T02:50:00Z")
    bare = msg("x-2", "c", "a@b.com", "maxwell@golaunchcontrol.com", "hi", "<x2>", receivedDateTime=None)
    rows = outlook_sync.to_rows(account, [sent, bare], own, {}, {})
    assert rows[0]["created_at"] == "2026-11-24T02:50:00Z"
    assert rows[1]["created_at"] and rows[1]["created_at"].startswith("20")


# --- how far back a first sync reads (automation_settings.mailbox_sync_lookback_days) ---------------

class SettingsResp:
    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self.rows = rows

    def json(self) -> list[dict[str, Any]]:
        return self.rows


class SettingsStore(FakeStore):
    """FakeStore plus the automation_settings read, counted."""

    def __init__(self, row: dict[str, Any] | None = None, fail: bool = False) -> None:
        super().__init__()
        self.row, self.fail, self.settings_reads = row, fail, 0

    def outlook_accounts(self) -> list[dict[str, Any]]:
        return [{"id": "acc", "address": "maxwell@golaunchcontrol.com", "sync_cursor": None},
                {"id": "acc", "address": "maxwell@golaunchcontrol.com", "sync_cursor": None}]

    def _req(self, method: str, path: str, **kw: Any) -> SettingsResp:
        assert (method, path) == ("GET", "automation_settings")
        self.settings_reads += 1
        if self.fail:
            raise RuntimeError("down")
        return SettingsResp([self.row] if self.row is not None else [])


def _lookback_days(value: Any) -> int:
    return outlook_sync.first_run_lookback(SettingsStore({"mailbox_sync_lookback_days": value})).days  # type: ignore[arg-type]


def test_the_lookback_defaults_to_thirty_days_whatever_goes_wrong() -> None:
    thirty = outlook_sync.FIRST_RUN_LOOKBACK
    assert thirty.days == 30
    for store in (SettingsStore(None), SettingsStore({}), SettingsStore(fail=True)):
        assert outlook_sync.first_run_lookback(store) == thirty  # type: ignore[arg-type]
    assert (_lookback_days(None), _lookback_days("soon"), _lookback_days(True)) == (30, 30, 30)


def test_the_lookback_setting_is_clamped() -> None:
    assert (_lookback_days(90), _lookback_days(0), _lookback_days(-5), _lookback_days(9999)) == (90, 1, 1, 365)


def test_a_pass_reads_the_setting_once_and_walks_back_that_far(monkeypatch: Any) -> None:
    monkeypatch.setattr(outlook_sync.alarms, "record", lambda *a, **k: None)
    store, graph = SettingsStore({"mailbox_sync_lookback_days": 60}), FakeGraph()
    seen: list[Any] = []
    real = outlook_sync.sync_account

    def spy(s: Any, g: Any, account: Any, now: Any = None, lookback: Any = None) -> int:
        seen.append(lookback)
        return real(s, g, account, now=datetime(2026, 10, 19, tzinfo=UTC), lookback=lookback)

    monkeypatch.setattr(outlook_sync, "sync_account", spy)
    outlook_sync.sync_all(store, graph)  # type: ignore[arg-type]
    assert store.settings_reads == 1 and [d.days for d in seen] == [60, 60]
    assert "receivedDateTime+ge+2026-08-20T00:00:00Z" in graph.urls[0]
