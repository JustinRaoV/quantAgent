"""Equities endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Query

from .. import studies
from ..equity import service as equity
from ..equity import spec as mandates
from ..equity import trials
from ..equity.diagnostics import diagnose
from ..equity.simulation import simulate as mixed_simulation
from ..equity.verification import Checkpoint, partition
from .responses import output
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api")
    db = services.db
    library = services.library
    experiments = services.experiments

    @router.get("/lab/equity")
    def equity_catalog():
        return output(library.catalog())

    @router.get("/lab/equity/optimization")
    def research_status():
        return output(experiments.metadata())

    @router.get("/lab/equity/optimization/result")
    def research_result(slot: trials.Slot):
        return output(experiments.present(slot))

    @router.post("/lab/equity/optimization")
    def research_start(item: trials.Request):
        return output(experiments.start(item), 202)

    @router.post("/lab/equity/optimization/design")
    def research_design(design: trials.Design):
        return output(experiments.preview(design))

    @router.delete("/lab/equity/optimization")
    def research_stop():
        return output(experiments.stop(allocation=False))

    @router.post("/lab/equity/optimization/reveal")
    def research_reveal(item: trials.Reveal):
        return output(trials.add_comparisons(experiments.reveal(item)))

    @router.get("/lab/equity/sync")
    def equity_progress():
        return output(library.status())

    @router.post("/lab/equity/sync")
    def equity_update():
        return output(experiments.sync(), 202)

    @router.post("/lab/equity/financials")
    def financial_update(all_periods: bool = False):
        return output(experiments.sync(financial=True, all_periods=all_periods), 202)

    @router.delete("/lab/equity/sync")
    def equity_cancel():
        return output(library.stop())

    @router.post("/lab/equity/replay")
    def equity_replay(item: equity.Replay):
        return output(mixed_simulation(item.study, library.market(item.fingerprint)))

    @router.post("/lab/equity/compose")
    def equity_compose(item: equity.Composition):
        from ..equity.portfolio import compose

        return output(compose(item.study, library.market(item.fingerprint)))

    @router.post("/lab/equity/signal")
    def signal_snapshot(item: equity.Inspection):
        return output(equity.inspect(item, library.market(item.fingerprint)))

    @router.post("/lab/equity/profile")
    def factor_profile(item: equity.Profile):
        from ..equity.research import profile

        return output(profile(item, library.market(item.fingerprint)))

    @router.post("/lab/equity/evidence")
    def factor_evidence(item: equity.Evidence):
        from ..equity.research import proof

        return output(proof(item, library.market(item.fingerprint)))

    @router.post("/lab/equity/exposures")
    def holding_factors(item: equity.Exposure):
        from ..equity.research import exposures

        return output(exposures(item, library.market(item.fingerprint)))

    @router.post("/lab/equity/chronology")
    def factor_history(item: equity.Evidence):
        from ..equity.research import chronology

        return output(chronology(item, library.market(item.fingerprint)))

    @router.post("/lab/equity/diagnostics")
    def factor_diagnostics(item: equity.Replay):
        return output(diagnose(item.study, library.market(item.fingerprint)))

    @router.post("/lab/equity/verify")
    def equity_verify(item: Checkpoint):
        return output(partition(item.study, library.market(item.fingerprint), item.until))

    @router.get("/lab/equity/studies")
    def equity_studies(baskets: bool = False):
        with db.txn() as c:
            return output(mandates.saved(c, baskets))

    @router.post("/lab/equity/studies")
    def equity_create(item: mandates.Mandate | mandates.Basket):
        with db.txn(write=True) as c:
            return output(mandates.save(c, item), 201)

    @router.put("/lab/equity/studies/{key}")
    def equity_replace(
        key: studies.StudyId, item: mandates.Mandate | mandates.Basket, version: int = Query(ge=1)
    ):
        with db.txn(write=True) as c:
            return output(mandates.save(c, item, key, version))

    @router.delete("/lab/equity/studies/{key}")
    def equity_drop(key: studies.StudyId, version: int = Query(ge=1)):
        with db.txn(write=True) as c:
            mandates.remove(c, key, version)
        return output(dict(deleted=key))

    return router
