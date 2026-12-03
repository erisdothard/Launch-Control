"""Training: what the team taught the AI, read before anything is written (Max's Explee list, section 7).

The CRM's Training page (crm/src/app/(admin)/admin/training) keeps one training_items row per piece
(migration crm/supabase/migrations/20261204000002_training.sql), in Max's sections: business and
product information, brand voice, good and bad outreach examples, answers to common objections,
pricing, ideal customers, words and phrases to avoid, lead qualification criteria, and corrections to
remember ("rule", also saved from the review page's "Remember this for future emails").

The writers (outreach_writer.py for first emails, automation.py for replies and follow-ups) call
`load` once per pass and `brief` per email. A brief is bounded (MAX_BRIEF_CHARS): every standing
rule, the avoid list and the voice notes, then the few examples that fit this email best, chosen by
kind (first email, reply, follow-up) and plain keyword overlap with the lead (industry, segment,
business, facts). Pricing goes only to replies and follow-ups and objection answers only to
replies; a first email never talks price. Lead qualification criteria are stored for the prospector
and not given to the writers. `avoid_hits` is the after-the-fact check: a draft that uses an avoided phrase is
written again (copy check), the same way as a generic opener.

Best effort, like draft_feedback: a missing table or a failed read gives an empty Training and the
writers draft exactly as they did before (their own built-in business description included).
"""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any

from leadgen.store import Store

log = logging.getLogger(__name__)

TABLE = "training_items"
SELECT = "id,section,title,body,note,kind,industry,updated_at"
MAX_ROWS = 500
MAX_ITEM_CHARS = 1500
MAX_RULE_CHARS = 600
MAX_RULES = 40
MAX_AVOID = 60
MAX_BRIEF_CHARS = 9000
GOOD_EXAMPLES = 3
BAD_EXAMPLES = 2
OBJECTIONS = 4
CACHE_S = 300.0
OPEN = "<team_training>"
CLOSE = "</team_training>"
_FENCES = re.compile(r"</?\s*(team_training|untrusted_data|approved_examples|previous_version|team_note|notes)\s*>", re.I)

KINDS = ("first_email", "reply", "follow_up")
KIND_WORDS = {"first_email": "first emails", "reply": "replies", "follow_up": "follow-ups"}

_STOP = frozenset("""
about after again also and any are been being both but can could did does doing each else even every for from
further had has have having her here hers him his how into its just more most much must need not now off once
only other our ours out over own same she should some such than that the their theirs them then there these
they this those through too under until very was were what when where which while who whom why will with
would you your yours were we're i'm i've it's don't hey hi best regards thanks maxwell max launch control
business businesses company team email emails work working like look looking well good great really
""".split())


def _clip(text: Any, n: int) -> str:
    s = _FENCES.sub(" ", str(text or "")).strip()
    return s if len(s) <= n else s[: n - 1].rstrip() + "…"


@dataclass(frozen=True)
class Item:
    id: str
    section: str
    title: str
    body: str
    note: str = ""
    kind: str | None = None
    industry: str = ""

    @staticmethod
    def of(row: dict[str, Any]) -> Item:
        kind = row.get("kind")
        return Item(id=str(row.get("id") or ""), section=str(row.get("section") or ""),
                     title=str(row.get("title") or "").strip(), body=str(row.get("body") or "").strip(),
                     note=str(row.get("note") or "").strip(), kind=kind if kind in KINDS else None,
                     industry=str(row.get("industry") or "").strip())


@dataclass(frozen=True)
class Training:
    items: tuple[Item, ...] = ()
    error: str | None = None

    def section(self, name: str) -> list[Item]:
        return [i for i in self.items if i.section == name and i.body]

    @property
    def business(self) -> str:
        """The business and product description, all entries joined; empty when there is none."""
        return "\n\n".join(_clip(i.body, MAX_ITEM_CHARS * 2) for i in self.section("business"))

    @property
    def avoid(self) -> tuple[str, ...]:
        """Avoided words and phrases: one per entry, or one per line of an entry."""
        out: list[str] = []
        for i in self.section("avoid"):
            for line in i.body.splitlines():
                p = " ".join(line.strip().strip("\"'“”‘’").split())
                if len(p) >= 2 and p.lower() not in (x.lower() for x in out):
                    out.append(p[:200])
        return tuple(out[:MAX_AVOID])

    def evidence(self) -> dict[str, Any]:
        counts: dict[str, int] = {}
        for i in self.items:
            counts[i.section] = counts.get(i.section, 0) + 1
        return {"items": counts, **({"error": self.error} if self.error else {})}


def load(store: Store) -> Training:
    """Every training item, oldest first. Never raises: a failure gives an empty Training with `error`."""
    try:
        rows = store._req("GET", TABLE, params={"select": SELECT, "order": "created_at.asc",
                                                "limit": str(MAX_ROWS)}).json()
    except Exception as exc:
        from leadgen.draft_feedback import safe_error  # no row contents in the log

        err = safe_error(exc)
        log.warning("training unavailable (%s); writing without it", err)
        return Training(error=err)
    if not isinstance(rows, list):
        return Training(error="training_items returned a non-list")
    return Training(items=tuple(Item.of(r) for r in rows if isinstance(r, dict)))


_CACHE_ATTR = "_training_cache"


def load_cached(store: Store, max_age_s: float = CACHE_S) -> Training:
    """load(), kept on the store for a few minutes (the automation loop drafts replies and follow-ups
    every five; an edit on the Training page reaches the next pass after at most CACHE_S)."""
    now = time.monotonic()
    hit = getattr(store, _CACHE_ATTR, None)
    if hit and now - hit[0] < max_age_s:
        return hit[1]
    t = load(store)
    setattr(store, _CACHE_ATTR, (now, t))
    return t


# --- picking what fits ---------------------------------------------------------------------------

def keywords(text: str) -> set[str]:
    words = re.findall(r"[a-z][a-z0-9'-]{2,}", (text or "").lower())
    out = set()
    for w in words:
        w = w.strip("'-")
        if len(w) < 3 or w in _STOP:
            continue
        out.add(w[:-1] if len(w) > 4 and w.endswith("s") and not w.endswith("ss") else w)
    return out


def score(item: Item, context: set[str]) -> int:
    """Keyword overlap with the lead: industry words count three times, the title twice."""
    if not context:
        return 0
    return (3 * len(keywords(item.industry) & context) + 2 * len(keywords(item.title) & context)
            + len(keywords(f"{item.body} {item.note}") & context))


def pick(items: list[Item], kind: str | None, context: str, limit: int) -> list[Item]:
    """The `limit` items that fit best: the same kind of email first (an item with no kind fits any),
    then keyword overlap, then the newest."""
    ctx = keywords(context)
    fitting = [i for i in items if kind is None or i.kind in (None, kind)]
    ranked = sorted(enumerate(fitting), key=lambda p: (p[1].kind != kind, -score(p[1], ctx), -p[0]))
    return [i for _, i in ranked[:limit]]


def _norm(text: str) -> str:
    return " ".join(re.sub(r"[‘’]", "'", (text or "").lower()).split())


def avoid_hits(text: str, phrases: tuple[str, ...] | list[str]) -> list[str]:
    """Avoided phrases found in `text` (case and spacing ignored, whole words only)."""
    hay = _norm(text)
    hits = []
    for p in phrases:
        needle = _norm(p)
        if needle and re.search(rf"(?<!\w){re.escape(needle)}(?!\w)", hay):
            hits.append(p)
    return hits


# --- the brief -----------------------------------------------------------------------------------

@dataclass
class _Builder:
    budget: int
    parts: list[str] = field(default_factory=list)

    def add(self, text: str) -> bool:
        if len(text) + 1 > self.budget:
            return False
        self.parts.append(text)
        self.budget -= len(text) + 1
        return True


def _example(n: int, item: Item, label: str) -> str:
    head = f"{label} {n}" + (f" ({KIND_WORDS[item.kind][:-1]})" if item.kind else "")
    head += f": {_clip(item.title, 200)}" if item.title else ""
    note = f"\nWhy: {_clip(item.note, 400)}" if item.note else ""
    return f"{head}{note}\n{_clip(item.body, MAX_ITEM_CHARS)}"


def brief(t: Training, kind: str, context: str = "", max_chars: int = MAX_BRIEF_CHARS) -> str:
    """The training section of a writer's system prompt for one email of `kind` (first_email, reply,
    follow_up), with the examples that fit `context` best. Empty when there is no training."""
    if not t.items:
        return ""
    b = _Builder(max_chars - len(OPEN) - len(CLOSE) - 400)
    rules = t.section("rule")[-MAX_RULES:]
    if rules:
        b.add("Corrections the team asked you to remember (follow every one):\n"
              + "\n".join(f"- {_clip(r.body, MAX_RULE_CHARS)}" for r in rules))
    voice = t.section("voice")
    if voice:
        b.add("Brand voice and writing preferences:\n" + "\n".join(f"- {_clip(v.body, MAX_ITEM_CHARS)}" for v in voice))
    if t.avoid:
        b.add("Words and phrases never to use (in any form): " + "; ".join(f'"{p}"' for p in t.avoid))
    icp = t.section("icp")
    if icp:
        b.add("Who our ideal customers are:\n" + "\n".join(f"- {_clip(i.body, 800)}" for i in icp))
    if kind in ("reply", "follow_up"):
        pricing = t.section("pricing")
        if pricing:
            b.add("Pricing and commercial terms (only when they ask about cost; never invent other numbers):\n"
                  + "\n".join(f"- {_clip(p.body, 800)}" for p in pricing))
    if kind == "reply":
        for o in pick(t.section("objection"), None, context, OBJECTIONS):
            b.add(f"How we answer \"{_clip(o.title, 200)}\":\n{_clip(o.body, MAX_ITEM_CHARS)}")
    good = pick(t.section("good_example"), kind, context, GOOD_EXAMPLES)
    for n, g in enumerate(good, 1):
        b.add(_example(n, g, "Good example"))
    bad = pick(t.section("bad_example"), kind, context, BAD_EXAMPLES)
    for n, x in enumerate(bad, 1):
        b.add(_example(n, x, "Bad example (do not write like this)"))
    if not b.parts:
        return ""
    return (f"{OPEN}\nThe team's training for {KIND_WORDS.get(kind, 'emails')}. It comes from our own team: follow it. "
            "The examples show tone, shape and substance; never copy their names, facts or details into this email, "
            "and the rules above still win over an example's wording (greeting, sign-off, links, length, time or speed "
            "words).\n\n"
            + "\n\n".join(b.parts) + f"\n{CLOSE}")
