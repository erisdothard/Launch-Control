"""Sales lab: the evidence harness. Where do replies, interest, meetings and deals come from?

Every lead that got at least one outbound email is one row: who it went from, what kind of
address it went to, the segment, the source, the first email's length and whether it carried a
link, how big that day's batch from that mailbox was, and how far the lead got:
reply -> positive reply -> meeting -> deal -> won.

The same funnel is then cut by each of those attributes. Each cut carries its own n and a 95%
Wilson interval on the reply rate, and a cut under MIN_N leads is marked "too small" so nobody
reads a cause out of three data points.

Read-only. Unlike metrics.snapshot it counts every outreach lead, not only source='lead-gen',
because the question is which channel works, and the Explee conversations are part of the answer.
Replies follow metrics.is_auto_reply, and also drop bounces and out-of-office labels.

Usage:
    python -m leadgen.sales_lab --json data.json      # data dumped from the database
    python -m leadgen.sales_lab                       # reads SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY
"""

from __future__ import annotations

import argparse
import json
import math
import os
import re
import sys
from collections import Counter, defaultdict
from typing import Any

from leadgen import metrics

MIN_N = 30
POSITIVE = {"interested", "pricing", "more_info"}
NOT_A_REPLY = {"auto_reply", "out_of_office"}
GENERIC = re.compile(
    r"^(info|sales|contact|hello|hi|admin|office|team|support|booking|bookings|events?|service|shop|"
    r"inquiries|inquiry|enquiries|general|mail|racing|race|track|karting|reservations?|customerservice|"
    r"help|marketing|media|frontdesk|registration|register)\d*@", re.I)
FREE_MAIL = {"gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "aol.com", "icloud.com",
             "bellsouth.net", "protonmail.com", "comcast.net", "msn.com", "live.com"}
QUOTE = re.compile(r"(\n>|\nOn .{5,80} wrote:|\n-{2,}\s*Original|\n_{5,}|\nFrom: )", re.S)
CUTS = ("sender", "channel", "address_type", "segment", "source", "length", "link", "batch_size",
        "emails_sent", "campaign", "month")


def address_type(email: str | None) -> str:
    email = (email or "").strip().lower()
    if not email:
        return "none"
    if GENERIC.match(email):
        return "generic inbox"
    if email.split("@")[-1] in FREE_MAIL:
        return "personal mailbox"
    return "named person"


def own_words(body: str | None) -> int:
    """Words the sender wrote: the body before any quoted earlier message."""
    text = QUOTE.split("\n" + (body or ""), maxsplit=1)[0]
    return len(re.findall(r"[A-Za-z0-9'’$]+", text))


def length_bucket(words: int) -> str:
    return "under 80 words" if words < 80 else "80-125 words" if words <= 125 else "over 125 words"


def batch_bucket(n: int) -> str:
    return "1-10 that day" if n <= 10 else "11-40 that day" if n <= 40 else "41+ that day"


def channel(lead: dict[str, Any], sender: str) -> str:
    src = (lead.get("source") or "").lower()
    if "explee" in src:
        return "Explee (separate domains)"
    if sender.endswith("@golaunchcontrol.com"):
        return "CRM (golaunchcontrol.com)"
    return "other mailbox"


def wilson(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    if n == 0:
        return (0.0, 0.0)
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (round(max(0.0, c - h), 4), round(min(1.0, c + h), 4))


def lead_rows(data: dict[str, list[dict[str, Any]]]) -> list[dict[str, Any]]:
    leads = {x["id"]: x for x in data.get("leads", [])}
    msgs = sorted(data.get("email_messages", []), key=lambda m: str(m.get("created_at") or ""))
    meetings = {e["lead_id"] for e in data.get("calendar_events", []) if e.get("lead_id")}
    deals: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for d in data.get("deals", []):
        if d.get("from_lead_id"):
            deals[d["from_lead_id"]].append(d)

    out_by_lead: dict[str, list[dict[str, Any]]] = defaultdict(list)
    in_by_lead: dict[str, list[dict[str, Any]]] = defaultdict(list)
    per_day: Counter[tuple[str, str]] = Counter()
    for m in msgs:
        lid = m.get("lead_id")
        if lid not in leads:
            continue
        if m.get("direction") == "out" and m.get("status") == "sent":
            out_by_lead[lid].append(m)
            per_day[((m.get("from_address") or "").lower(), str(m.get("created_at") or "")[:10])] += 1
        elif m.get("direction") == "in":
            in_by_lead[lid].append(m)

    rows = []
    for lid, sent in out_by_lead.items():
        lead, first = leads[lid], sent[0]
        sender = (first.get("from_address") or "").lower()
        # Any time, not only after our first CRM email: an Explee lead's reply comes before the CRM
        # holds any outbound for it (the first email went out from Explee's own domains).
        replies = [m for m in in_by_lead[lid]
                   if not metrics.is_auto_reply(m.get("subject"))
                   and m.get("reply_category") not in NOT_A_REPLY
                   and not re.match(r"\s*(undeliverable|delivery status|mail delivery|returned mail)",
                                    m.get("subject") or "", re.I)]
        words = own_words(first.get("body_text"))
        stages = {d.get("stage") for d in deals[lid]}
        rows.append({
            "lead_id": lid,
            "business": lead.get("business_name"),
            "sender": sender or "(unknown)",
            "channel": channel(lead, sender),
            "address_type": address_type(lead.get("email")),
            "segment": lead.get("segment") or lead.get("fit_segment") or "(none)",
            "source": lead.get("source") or "(none)",
            "length": length_bucket(words),
            "words": words,
            "link": "link in first email" if re.search(r"https?://|www\.", first.get("body_text") or "") else "no link",
            "batch_size": batch_bucket(per_day[(sender, str(first.get("created_at") or "")[:10])]),
            "emails_sent": "1 email" if len(sent) == 1 else "2 emails" if len(sent) == 2 else "3+ emails",
            "campaign": "campaign" if first.get("campaign_id") else "one-off",
            "month": str(first.get("created_at") or "")[:7],
            "replied": bool(replies),
            "positive": any(m.get("reply_category") in POSITIVE for m in replies) or bool(stages - {"lost"}),
            "meeting": lid in meetings or lead.get("status") == "meeting",
            "deal": bool(deals[lid]),
            "won": "won" in stages or lead.get("status") == "converted",
        })
    return rows


def funnel(rows: list[dict[str, Any]]) -> dict[str, Any]:
    n = len(rows)
    k = sum(r["replied"] for r in rows)
    lo, hi = wilson(k, n)
    return {"leads": n, "replied": k, "positive": sum(r["positive"] for r in rows),
            "meetings": sum(r["meeting"] for r in rows), "deals": sum(r["deal"] for r in rows),
            "won": sum(r["won"] for r in rows), "reply_rate": round(k / n, 4) if n else 0.0,
            "reply_rate_95": [lo, hi], "too_small": n < MIN_N}


def analyze(data: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    rows = lead_rows(data)
    cuts: dict[str, dict[str, Any]] = {}
    for cut in CUTS:
        groups: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for r in rows:
            groups[r[cut]].append(r)
        cuts[cut] = {g: funnel(v) for g, v in sorted(groups.items(), key=lambda kv: -len(kv[1]))}
    return {"total": funnel(rows), "cuts": cuts,
            "replied_leads": [{k: r[k] for k in ("business", "sender", "channel", "address_type", "segment",
                                                  "source", "words", "positive", "meeting", "deal")}
                              for r in rows if r["replied"]],
            "min_n": MIN_N}


def markdown(report: dict[str, Any]) -> str:
    t = report["total"]
    lines = [f"# Sales lab\n\nAll outreach: {t['leads']} leads emailed, {t['replied']} replied "
             f"({t['reply_rate']:.1%}), {t['positive']} positive, {t['meetings']} meetings, "
             f"{t['deals']} deals, {t['won']} won.\n"]
    for cut, groups in report["cuts"].items():
        lines.append(f"\n## By {cut.replace('_', ' ')}\n\n| group | leads | replied | rate (95% range) | positive | meetings | deals | won |\n|---|---|---|---|---|---|---|---|")
        for g, f in groups.items():
            lo, hi = f["reply_rate_95"]
            flag = " (too small)" if f["too_small"] else ""
            lines.append(f"| {g}{flag} | {f['leads']} | {f['replied']} | {f['reply_rate']:.1%} ({lo:.0%}-{hi:.0%}) "
                         f"| {f['positive']} | {f['meetings']} | {f['deals']} | {f['won']} |")
    lines.append("\n## Every lead that replied\n\n| business | channel | sender | address | segment | words | positive | meeting |\n|---|---|---|---|---|---|---|---|")
    for r in report["replied_leads"]:
        lines.append(f"| {r['business']} | {r['channel']} | {r['sender']} | {r['address_type']} | {r['segment']} "
                     f"| {r['words']} | {'yes' if r['positive'] else ''} | {'yes' if r['meeting'] else ''} |")
    return "\n".join(lines) + "\n"


def load(store: Any) -> dict[str, list[dict[str, Any]]]:
    return {
        "leads": metrics._all(store, "leads", {"select": "id,business_name,email,segment,fit_segment,source,status"}),
        "email_messages": metrics._all(store, "email_messages", {
            "select": "id,lead_id,direction,status,from_address,subject,body_text,campaign_id,reply_category,created_at"}),
        "calendar_events": metrics._all(store, "calendar_events", {"select": "id,lead_id", "lead_id": "not.is.null"}),
        "deals": metrics._all(store, "deals", {"select": "id,from_lead_id,stage"}),
    }


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="leadgen.sales_lab", description=__doc__.splitlines()[0])
    p.add_argument("--json", help="read data from this JSON file instead of the database")
    p.add_argument("--out", help="write the JSON report here (markdown goes to stdout)")
    args = p.parse_args(argv)
    if args.json:
        with open(args.json) as f:
            data = json.load(f)
    else:
        from leadgen.store import Store
        data = load(Store(os.environ["SUPABASE_URL"], os.environ["SUPABASE_SERVICE_ROLE_KEY"]))
    report = analyze(data)
    if args.out:
        with open(args.out, "w") as f:
            json.dump(report, f, indent=1)
    sys.stdout.write(markdown(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
