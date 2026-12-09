"""Market Finder: brands and makers like Hyper Racer that are entering or growing in the US.

Why it exists (Dec 9 2026): lead gen only searches Google Maps by US town, so it finds small local
operators. Of 238 cold emails to them, 3 got a human reply and all 3 declined (CRM). Max's ideal
client (Oct 2 "Company Branding" email) is a legitimate high-ticket product with money to grow and no
real business development team: usually a maker, or its US importer, that needs US dealers,
partners or buyers. Those companies show up in news and trade press, not on a map.

Once a day it checks the pool; at most once a week, and only while fewer than MIN_POOL such leads are waiting to be drafted, this agent asks
Claude (with web search) for companies with a recent, sourced US market-entry or dealer-growth
signal. Every lead it keeps has a hook that cites the page it came from; an email is kept only when
Claude found it published on a page. New domains only: a company already in the CRM, or one a person
deleted, is never added again. Leads land as source "lead-gen" with signals.search_profile
"market-entry", so the Outreach Writer drafts for them like any other prospect, first in its order.
It never sends anything.
"""

from __future__ import annotations

import json
import logging
import re
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

import anthropic

from leadgen import agent_log
from leadgen.dedupe import company_keys, keys_of, normalize_domain
from leadgen.metrics import PROSPECT_SOURCE
from leadgen.store import Store

log = logging.getLogger(__name__)

AGENT = "market-finder"
PROFILE = "market-entry"
MODEL = "claude-sonnet-5-5"
TIMEOUT_S = 300.0
RUN_EVERY = timedelta(days=7)
MIN_POOL = 15  # draftable market-entry leads below this: go find more
MIN_FIT = 55
MAX_PER_SEARCH = 8

# The Outreach Writer ranks these first (outreach_writer.SEGMENT_TIER). Not the dealer-profile labels,
# which the writer holds for the dealer email.
SEGMENTS = ("Race car manufacturer", "Vehicle maker", "Dealer / importer", "EV / powersports")

# One web-search pass per angle; each asks for a different kind of signal.
ANGLES = (
    "Race car and track car makers (outside or inside the US) announcing a US launch, a first US dealer, "
    "a US distributor, or a search for US dealers or partners.",
    "Low-volume performance, sports, hyper and restomod car makers and coachbuilders entering the US "
    "or adding US dealers, showrooms or sales partners.",
    "Premium electric motorcycle, off-road and powersports brands launching in the US or recruiting US "
    "dealers.",
    "Newly appointed exclusive US importers or distributors of high-ticket vehicles, race cars or "
    "premium powersports, and makers that just opened a US subsidiary or office.",
)

SYSTEM = (
    "You find sales prospects for Launch Control, a business development firm. Its proof: for Hyper Racer, "
    "a race car maker bringing its X1 to the US, it built the US site, CRM and dealer and buyer pipeline, "
    "and its partner Max runs Hyper Racer's US sales and dealer development. Ideal prospects sell a "
    "legitimate, high-ticket product (race cars, performance or specialty vehicles, premium powersports), "
    "have money to grow, and have no large US sales team: usually a maker or its US importer that needs "
    "US dealers, partners or buyers. Not a fit: big established brands with national dealer networks "
    "(Ferrari, Porsche, Harley-Davidson, Polaris and the like), single local shops, track days, karting, "
    "sim racing, retailers and parts sellers.\n\n"
    "Search the web for companies with a recent (within about 18 months) public signal: a US launch, a "
    "first or new US dealer or distributor, a dealer-recruitment page or announcement, a new US office. "
    "Only report what you read on a page. Never guess an email address: include one only if it is "
    "published on a page you read, and give that page. Reply with ONLY a JSON object:\n"
    '{"companies": [{"business_name": "", "website": "", "segment": "one of: '
    + ", ".join(SEGMENTS) + '", '
    '"city": "", "state": "", "contact_name": "", "contact_title": "", "email": "", "email_source": "", '
    '"phone": "", "hook": "one plain sentence: the dated, specific US signal", "hook_source": "URL of the page", '
    '"why_lead": "one or two sentences on why they fit", "fit_score": 0}]}\n'
    f"At most {MAX_PER_SEARCH} companies, best fit first. Leave a field empty when you did not find it. "
    "fit_score is 0 to 100 for how closely they match the ideal prospect."
)

_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[a-z]{2,}$", re.I)
_URL = re.compile(r"^https?://\S+$", re.I)


class Searcher(Protocol):
    def search(self, angle: str, exclude: list[str]) -> str: ...


class ClaudeSearch:
    def __init__(self, client: anthropic.Anthropic | None = None, model: str = MODEL) -> None:
        self.client = client or anthropic.Anthropic(max_retries=2, timeout=TIMEOUT_S)
        self.model = model

    def search(self, angle: str, exclude: list[str]) -> str:
        skip = ", ".join(exclude[:150])
        msg = self.client.messages.create(
            model=self.model, max_tokens=6000, system=SYSTEM,
            tools=[{"type": "web_search_20250305", "name": "web_search", "max_uses": 10}],
            messages=[{"role": "user", "content": f"Find: {angle}\nAlready known, skip these: {skip or 'none'}"}],
        )
        return "".join(getattr(b, "text", "") for b in msg.content if getattr(b, "type", "") == "text")


def _clean(value: Any, limit: int) -> str:
    return " ".join(str(value or "").split())[:limit]


def parse(text: str) -> list[dict[str, Any]]:
    """The model's JSON, reduced to leads we can stand behind: a website, a sourced hook, a known
    segment and a fit at or above MIN_FIT. An email without a source page is dropped, not the lead."""
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        return []
    try:
        data = json.loads(m.group(0))
    except json.JSONDecodeError:
        return []
    raw = data.get("companies") if isinstance(data, dict) else None
    out: list[dict[str, Any]] = []
    for c in raw if isinstance(raw, list) else []:
        if not isinstance(c, dict):
            continue
        website = _clean(c.get("website"), 300)
        if website and not website.startswith("http"):
            website = "https://" + website
        domain = normalize_domain(website)
        hook, hook_source = _clean(c.get("hook"), 400), _clean(c.get("hook_source"), 500)
        try:
            fit = int(c.get("fit_score") or 0)
        except (TypeError, ValueError):
            fit = 0
        name = _clean(c.get("business_name"), 200)
        if not (name and domain and hook and _URL.match(hook_source) and c.get("segment") in SEGMENTS):
            continue
        if fit < MIN_FIT:
            continue
        email, email_source = _clean(c.get("email"), 200).lower(), _clean(c.get("email_source"), 500)
        if not (_EMAIL.match(email) and _URL.match(email_source)):
            email, email_source = "", ""
        out.append({
            "business_name": name, "website": website, "domain": domain, "segment": c["segment"],
            "city": _clean(c.get("city"), 100) or None, "state": _clean(c.get("state"), 100) or None,
            "contact_name": _clean(c.get("contact_name"), 120) or None,
            "contact_title": _clean(c.get("contact_title"), 200) or None,
            "email": email, "email_source": email_source, "phone": _clean(c.get("phone"), 40),
            "hook": hook, "hook_source": hook_source, "why_lead": _clean(c.get("why_lead"), 600),
            "fit_score": min(fit, 100),
        })
    return out


def lead_row(c: dict[str, Any], today: str) -> dict[str, Any]:
    sources = f"Hook source: {c['hook_source']}" + (f" | email source: {c['email_source']}" if c["email"] else "")
    return {
        "business_name": c["business_name"], "website": c["website"], "domain": c["domain"],
        "segment": c["segment"], "fit_segment": c["segment"], "city": c["city"], "state": c["state"],
        "contact_name": c["contact_name"], "contact_title": c["contact_title"],
        "email": c["email"], "phone": c["phone"], "status": "new", "temperature": "cold",
        "source": PROSPECT_SOURCE, "score": c["fit_score"], "fit_score": c["fit_score"],
        "why_lead": c["why_lead"] or None, "outreach_hook": c["hook"],
        "notes": f"Market Finder {today}. {sources}",
        "signals": {"search_profile": PROFILE, "pages_crawled": 2 if c["email"] else 1,
                    "hook_source": c["hook_source"], "email_source": c["email_source"] or None},
    }


# --- the CRM side ----------------------------------------------------------------------------------

def known(store: Store) -> tuple[set[str], list[str]]:
    """Company keys of every lead in the CRM and every deleted company, plus the names of earlier
    market-entry leads (so the model can skip the ones it would otherwise find again)."""
    from leadgen.metrics import _all
    rows = _all(store, "leads", {"select": "id,business_name,email,phone,website,domain,city,signals"})
    keys = keys_of(rows) | keys_of(store.blocked_companies())
    names = sorted({r["business_name"] for r in rows if r.get("business_name")
                    and isinstance(r.get("signals"), dict) and r["signals"].get("search_profile") == PROFILE})
    return keys, names


def pool_size(store: Store) -> int:
    """Market-entry leads the writer can still draft: new, with an email, on no campaign, not held
    for the dealer email (its specialty-builder label)."""
    rows = store._req("GET", "leads", params={
        "select": "id,segment,signals", "status": "eq.new", "do_not_contact": "eq.false", "email": "neq.",
        "signals->>search_profile": f"eq.{PROFILE}"}).json()
    from leadgen.outreach_writer import held_for_dealer_email
    ids = [r["id"] for r in rows if not held_for_dealer_email({**r, "signals": None})]
    if not ids:
        return 0
    from leadgen.outreach_writer import emailed_leads, leads_on_live_campaigns
    return len(set(ids) - emailed_leads(store, ids) - leads_on_live_campaigns(store, ids))


CHECK_EVERY = timedelta(days=1)


def last_finished(store: Store, searched_only: bool = False) -> datetime | None:
    params = {"agent": f"eq.{AGENT}", "status": "eq.done", "select": "started_at",
              "order": "started_at.desc", "limit": "1"}
    if searched_only:
        params["evidence->>searched"] = "eq.true"
    rows = store._req("GET", "agent_runs", params=params).json()
    return datetime.fromisoformat(rows[0]["started_at"].replace("Z", "+00:00")) if rows else None


def due(store: Store, now: datetime) -> bool:
    """Look at the pool once a day; search at most once a week. A pass that found the pool full did
    not search, so it never holds off the next search."""
    last = last_finished(store)
    if last is not None and now - last < CHECK_EVERY:
        return False
    searched = last_finished(store, searched_only=True)
    return searched is None or now - searched >= RUN_EVERY


def insert(store: Store, rows: list[dict[str, Any]]) -> int:
    if not rows:
        return 0
    resp = store._req("POST", "leads", params={"on_conflict": "domain"},
                      prefer="resolution=ignore-duplicates,return=representation", json=rows)
    return len(resp.json() or [])


def run_weekly(store: Store, now: datetime | None = None, searcher: Searcher | None = None) -> str | None:
    """Find and save new market-entry leads, when due and the pool is low. Returns the decision text,
    or None when not due."""
    now = now or datetime.now(UTC)
    if not due(store, now):
        return None
    with agent_log.agent_run(store, AGENT) as run:
        waiting = pool_size(store)
        run.evidence = {"pool": waiting, "min_pool": MIN_POOL, "searched": False}
        if waiting >= MIN_POOL:
            run.decision = f"{waiting} market-entry leads still waiting for a first email; not searching"
            return run.decision
        searcher = searcher or ClaudeSearch()
        taken, names = known(store)
        found: list[dict[str, Any]] = []
        per_angle: dict[str, int] = {}
        for n, angle in enumerate(ANGLES):
            try:
                got = parse(searcher.search(angle, names))
            except anthropic.APIError as exc:
                log.warning("market finder search %d failed: %s", n, type(exc).__name__)
                got = []
            kept = 0
            for c in got:
                keys = company_keys(c)
                if keys & taken:
                    continue
                taken |= keys
                found.append(c)
                kept += 1
            per_angle[str(n)] = kept
        today = now.date().isoformat()
        added = insert(store, [lead_row(c, today) for c in found])
        with_email = sum(1 for c in found if c["email"])
        run.evidence.update({"searched": True, "per_angle": per_angle, "found": len(found), "added": added,
                             "with_email": with_email, "model": MODEL})
        run.decision = (f"added {added} market-entry leads ({with_email} with a published email); "
                        f"{waiting} were waiting")
        return run.decision
