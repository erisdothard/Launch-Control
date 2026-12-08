"""Orchestration: discover -> dedupe -> pre-filter -> enrich -> post-filter -> score -> store/export."""

from __future__ import annotations

import asyncio
import logging
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from leadgen import overrides, qualify
from leadgen.config import Config, supabase_env
from leadgen.dedupe import dedupe, drop_blocked, drop_known, keys_of
from leadgen.discover import champcar, directories, gmaps
from leadgen.discover.queries import build_queries
from leadgen.discover.seeds import load_seeds
from leadgen.enrich.crawl import Crawler, CrawlResult
from leadgen.enrich.extract import build_enrichment
from leadgen.export import write_csv, write_jsonl
from leadgen.filters import (
    call_list_reasons,
    contact_reasons,
    factor_reasons,
    is_blind,
    out_of_state_reasons,
    post_crawl_reasons,
    pre_crawl_reasons,
    with_reasons,
)
from leadgen.models import Enrichment, Lead
from leadgen.record import email_first_name, lead_row
from leadgen.score import Scorer
from leadgen.store import Store

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class RunOptions:
    limit: int | None = None
    dry_run: bool = False
    states: list[str] | None = None
    segments: list[str] | None = None
    no_score: bool = False
    max_queries: int | None = None
    rescore: bool = False
    refresh_existing: bool = False
    seed: str | None = None
    require: list[str] | None = None  # contact fields a kept lead must have: "email", "phone"
    # The run's brief as brief.Criteria.model_dump(), when the team wrote one (brief.apply sets it).
    criteria: dict[str, Any] | None = None
    qualify: bool = True  # the fit verdict after scoring (qualify.py); needs a model key


class RunCancelled(Exception):
    """Raised by a progress callback when the CRM cancelled the run."""


Progress = Callable[[str], None]


def _no_progress(_stage: str) -> None:
    return None


@dataclass
class RunSummary:
    run_dir: Path
    counts: dict[str, int] = field(default_factory=dict)
    exclusions: Counter[str] = field(default_factory=Counter)
    rows: list[dict[str, Any]] = field(default_factory=list)
    store_counts: dict[str, int] = field(default_factory=dict)


async def _enrich_one(crawler: Crawler, lead: Lead, sem: asyncio.Semaphore, today: date, max_chars: int) -> Lead:
    target = lead.place.website
    if not target or not lead.domain:
        crawl = CrawlResult(start_url=target, error="no_website" if not target else "non_business_domain")
    else:
        async with sem:
            crawl = await crawler.crawl(target)
    enrichment: Enrichment = build_enrichment(crawl, lead.place.emails, today, max_chars)
    return lead.model_copy(update={"enrichment": enrichment})


async def enrich_all(cfg: Config, leads: list[Lead], today: date) -> list[Lead]:
    e = cfg.enrich
    crawler = Crawler(cfg.user_agent, e.max_pages, e.per_host_delay_s, e.timeout_s, e.max_bytes)
    sem = asyncio.Semaphore(e.concurrency)
    try:
        return list(await asyncio.gather(
            *(_enrich_one(crawler, lead, sem, today, cfg.score.max_text_chars) for lead in leads)
        ))
    finally:
        await crawler.aclose()


async def score_all(cfg: Config, leads: list[Lead], rescore: bool) -> tuple[list[Lead], dict[str, int]]:
    scorer = Scorer(cfg.score, cfg.segment_labels, cfg.out_path() / "cache" / "scores", rescore=rescore)
    results = await asyncio.gather(*(scorer.score(lead) for lead in leads))
    out: list[Lead] = []
    for lead, res in zip(leads, results, strict=True):
        updated = lead.model_copy(update={"score": res}) if res else lead
        if res and res.exclude:
            updated = with_reasons(updated, [f"llm:{res.exclude_why or 'not a fit'}"[:160]])
        updated = with_reasons(updated, factor_reasons(updated, cfg.filters))
        out.append(updated)
    return out, scorer.stats


# How many leads are qualified at once (each is one blocking model call, run in a thread).
QUALIFY_CONCURRENCY = 4


async def qualify_all(qualifier: qualify.Qualifier | None, leads: list[Lead], store: Store | None,
                      include_crm: bool, check_prior: bool = True) -> list[Lead]:
    """Prior correspondence first (database, no model call), then the fit verdict. A rejected lead
    carries its plain-English reason as an exclude reason ('prior:...' or 'fit:...')."""
    sem = asyncio.Semaphore(QUALIFY_CONCURRENCY)

    async def one(lead: Lead) -> Lead:
        if store is not None and check_prior:
            try:
                prior = await asyncio.to_thread(qualify.prior_contact, store, lead, include_crm)
            except Exception as exc:
                log.warning("prior-contact check failed for %s: %s", lead.key, str(exc)[:160])
                prior = None
            if prior:
                v = qualify.prior_contact_verdict(prior)
                return with_reasons(lead.model_copy(update={"verdict": v}), [f"prior:{v.rejection_reason}"])
        if qualifier is None:
            return lead
        async with sem:
            v = await asyncio.to_thread(qualifier.qualify, lead)
        if v is None:
            return lead
        updated = lead.model_copy(update={"verdict": v})
        return updated if v.fit else with_reasons(updated, [f"fit:{v.rejection_reason}"])

    return list(await asyncio.gather(*(one(lead) for lead in leads)))


def _report_counts(store: Store | None, run_id: str | None, counts: dict[str, int]) -> None:
    """Live numbers for the Lead Gen page while the run is still going (finish_run writes the final ones)."""
    if store is None or run_id is None:
        return
    try:
        store._req("PATCH", "lead_gen_runs", params={"id": f"eq.{run_id}"}, prefer="return=minimal", json=counts)
    except Exception as exc:
        log.warning("live counts not saved: %s", str(exc)[:160])


def make_asker() -> qualify.Asker | None:
    """The qualifier's model; tests replace this."""
    return qualify.default_asker()


def _reason_key(reason: str) -> str:
    return reason.split(":", 1)[0]


async def run(cfg: Config, opts: RunOptions, run_id: str | None = None,
              progress: Progress = _no_progress) -> RunSummary:
    """Run the pipeline. `run_id` is a run the worker already claimed; otherwise one is started.
    `progress(stage)` is called between stages and may raise RunCancelled."""
    today = datetime.now(UTC).date()
    out_root = cfg.out_path()
    run_dir = out_root / "runs" / datetime.now(UTC).strftime("%Y%m%dT%H%M%SZ")
    summary = RunSummary(run_dir=run_dir)
    store: Store | None = None
    if not opts.dry_run:
        env = supabase_env()
        if env is None:
            raise RuntimeError("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set (tools/leadgen/.env). Use --dry-run.")
        store = Store(*env)
        # Knobs the Prospector changed at runtime (overrides.py) layer over config.yaml.
        cfg = overrides.apply(cfg, overrides.load(store))
        if run_id is None:
            run_id = store.start_run({"options": opts.__dict__, "max_queries": opts.max_queries or cfg.max_queries})
    try:
        summary = await _run(cfg, opts, today, out_root, summary, store, run_id, progress)
    except RunCancelled:
        if store and run_id:
            store.finish_run(run_id, "cancelled", summary.counts)
        raise
    except Exception as exc:
        if store and run_id:
            store.finish_run(run_id, "failed", summary.counts, error=f"{type(exc).__name__}: {exc}"[:500])
        raise
    if store and run_id:
        store.finish_run(run_id, "completed", summary.counts)
    return summary


async def _run(cfg: Config, opts: RunOptions, today: date, out_root: Path, summary: RunSummary,
               store: Store | None, run_id: str | None, progress: Progress = _no_progress) -> RunSummary:
    c = summary.counts
    progress("searching")
    if opts.seed:
        places = load_seeds(opts.seed, cfg)
        c["queries"] = 0
    else:
        queries = build_queries(cfg, opts.states, opts.segments, opts.max_queries)
        c["queries"] = len(queries)
        places = await asyncio.to_thread(gmaps.discover, queries, cfg.gmaps, out_root)
    use_champcar = cfg.champcar.enabled and not opts.seed and (
        opts.segments is None or champcar.SEGMENT in opts.segments)
    if any(d.enabled for d in cfg.directories) or use_champcar:
        crawler = Crawler(cfg.user_agent, 1, cfg.enrich.per_host_delay_s, cfg.enrich.timeout_s, cfg.enrich.max_bytes)
        try:
            places += await directories.discover(cfg, crawler.client, crawler.robots)
            if use_champcar:
                found = await champcar.discover(cfg.champcar, crawler.client, crawler.robots, out_root)
                c["champcar_teams"] = len(found)
                places += found
        finally:
            await crawler.aclose()
    c["raw_rows"] = len(places)
    leads = dedupe(places)
    c["found"] = len(leads)
    c["with_website"] = sum(1 for lead in leads if lead.domain)

    if store and not opts.refresh_existing:
        known = store.known_domains([lead.domain for lead in leads if lead.domain])
        leads, c["already_in_crm"] = drop_known(leads, known)
    if store:
        # Deleted from the CRM by a person: gone for good, even on a refresh of existing leads.
        leads, c["blocked"] = drop_blocked(leads, keys_of(store.blocked_companies()))

    leads = [with_reasons(lead, pre_crawl_reasons(lead, cfg.filters)) for lead in leads]
    leads = [with_reasons(lead, out_of_state_reasons(lead, opts.states, cfg.filters)) for lead in leads]
    excluded = [lead for lead in leads if lead.excluded]
    candidates = [lead for lead in leads if not lead.excluded]
    if opts.limit is not None:
        candidates = candidates[: opts.limit]
    log.info("found %d unique, %d pre-excluded, enriching %d", len(leads), len(excluded), len(candidates))
    _report_counts(store, run_id, {"found": c["found"]})
    progress("reading websites")

    enriched = await enrich_all(cfg, candidates, today)
    c["enriched"] = sum(1 for lead in enriched if lead.enrichment and lead.enrichment.ok)
    enriched = [with_reasons(lead, post_crawl_reasons(lead, cfg.filters, today, cfg.score.buyer))
                for lead in enriched]
    enriched = [with_reasons(lead, contact_reasons(lead, opts.require)) for lead in enriched]
    enriched = [with_reasons(lead, call_list_reasons(lead)) for lead in enriched]

    # Blind leads (no readable site) skip Claude: they are kept for the call list, unscored.
    to_score = [lead for lead in enriched if not lead.excluded and not is_blind(lead)]
    c["call_list"] = sum(1 for lead in enriched if not lead.excluded and is_blind(lead))
    _report_counts(store, run_id, {"enriched": c["enriched"]})
    progress("scoring")
    if not opts.no_score and to_score:
        scored, stats = await score_all(cfg, to_score, opts.rescore)
        c.update({f"score_{k}": v for k, v in stats.items()})
        by_key = {lead.key: lead for lead in scored}
        enriched = [by_key.get(lead.key, lead) for lead in enriched]

    # Qualifying: prior correspondence and the fit verdict, on every scored lead still in.
    to_qualify = [lead for lead in enriched if not lead.excluded and lead.score]
    if to_qualify:
        progress("qualifying")
        asker = make_asker() if opts.qualify and not opts.no_score else None
        qualifier = None
        if asker is not None:
            rejections = qualify.human_rejections(store) if store else []
            qualifier = qualify.Qualifier(asker, opts.criteria, rejections, cfg.segment_labels, cfg.score.buyer)
        check_prior = (opts.criteria or {}).get("exclude_prior_contacts", True) is not False
        judged = await qualify_all(qualifier, to_qualify, store, include_crm=not opts.refresh_existing,
                                   check_prior=check_prior)
        by_key = {lead.key: lead for lead in judged}
        enriched = [by_key.get(lead.key, lead) for lead in enriched]
        if qualifier:
            c.update({f"qualify_{k}": v for k, v in qualifier.stats.items()})
        c["prior_contact"] = sum(1 for lead in judged if lead.verdict and lead.verdict.prior_contact)

    final = enriched + excluded
    kept = [lead for lead in final if not lead.excluded]
    c["kept"] = len(kept)
    c["excluded"] = len(final) - len(kept)
    c["same_domain_email"] = sum(
        1 for lead in enriched if lead.enrichment and lead.enrichment.email_kind in ("personal", "role")
    )
    c["any_email"] = sum(1 for lead in enriched if lead.enrichment and lead.enrichment.email)
    c["named_decision_maker"] = sum(1 for lead in enriched if lead.contact)
    c["first_name_from_email"] = sum(1 for lead in enriched if not lead.contact and email_first_name(lead))
    summary.exclusions.update(_reason_key(r) for lead in final for r in lead.exclude_reasons)

    rows = [{**lead_row(lead, cfg), "excluded": lead.excluded} for lead in final]
    summary.rows = rows
    write_jsonl(rows, summary.run_dir / "leads.jsonl")
    write_csv([r for r in rows if not r["excluded"]], summary.run_dir / "leads.csv")
    write_csv([r for r in rows if r["excluded"]], summary.run_dir / "excluded.csv")

    if store:
        progress("saving")
        kept_rows = [{k: v for k, v in r.items() if k != "excluded"} for r in rows if not r["excluded"]]
        summary.store_counts = store.upsert_leads(kept_rows, run_id)
        _save_candidates(store, final, run_id)
    return summary


def _save_candidates(store: Store, final: list[Lead], run_id: str | None) -> None:
    """Every business this run judged, kept or rejected, with why (lead_gen_candidates). Kept ones
    link to their lead. A failure here is logged: the leads are already saved."""
    try:
        rows = [qualify.candidate_row(lead, run_id, lead.verdict) for lead in final]
        kept = [r["domain"] for r in rows if r["verdict"] == "qualified" and r["domain"]]
        ids = store.existing("domain", kept) if kept else {}
        for r in rows:
            match = ids.get(r["domain"] or "") if r["verdict"] == "qualified" else None
            r["lead_id"] = match["id"] if match else None
        qualify.save_candidates(store, rows)
    except Exception as exc:
        log.warning("candidates not saved for run %s: %s", run_id, str(exc)[:200])
