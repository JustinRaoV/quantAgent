"""Allocation endpoints."""

from __future__ import annotations

from fastapi import APIRouter

from .. import trials
from ..allocation import cadence
from ..allocation import service as allocation
from ..allocation.four_assets import Budget
from ..db import Problem
from ..equity import service as equity
from .responses import output
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api")
    db = services.db
    library = services.library
    experiments = services.experiments

    @router.get("/lab/allocation")
    def allocation_data():
        return output(allocation.desk(experiments))

    def comparison(source, years, budget=None):
        return output(
            cadence.compare(
                services.worker.market.prices,
                source,
                years,
                preview=services.preview == "sample",
                budget=budget,
            )
        )

    @router.get("/lab/allocation/cadence")
    def compare_frequencies(source: cadence.Source = "auto", years: int = 0):
        return comparison(source, years)

    @router.post("/lab/allocation/cadence")
    def compare_budget(budget: Budget, source: cadence.Source = "auto", years: int = 0):
        # Keep custom amounts and weights out of URLs, browser history and access logs.
        return comparison(source, years, budget)

    @router.get("/lab/allocation/templates")
    def allocation_presets():
        return output(allocation.templates())

    @router.get("/lab/allocation/cycles")
    def allocation_cycles():
        from ..allocation.cycles.study import read

        return output({"report": read(db.folder)})

    @router.get("/lab/allocation/cycles/job")
    def cycle_status():
        from ..allocation.cycles.study import prerequisites

        return output(
            {
                "inputs": prerequisites(db.folder),
                "sync": library.status(),
                "job": experiments.status(),
            }
        )

    @router.post("/lab/allocation/cycles/job")
    def start_cycle_job(item: trials.CycleRequest):
        if services.preview:
            raise Problem("开发预览不能生成或复核长周期研究。")
        return output(experiments.start(item), 202)

    @router.delete("/lab/allocation/cycles/job")
    def stop_cycle_job():
        return output(experiments.stop(scope="cycles"))

    @router.post("/lab/allocation/splits")
    def allocation_splits(item: equity.Composition):
        return output(allocation.split_check(item.study, library.market(item.fingerprint)))

    @router.get("/lab/allocation/status")
    def allocation_job():
        return output(experiments.status())

    @router.post("/lab/allocation")
    def allocation_grid(item: trials.AllocationRequest):
        return output(experiments.start(item), 202)

    @router.delete("/lab/allocation")
    def allocation_cancel():
        return output(experiments.stop(scope="allocation"))

    @router.post("/lab/allocation/replay")
    def allocation_replay(item: allocation.Comparison):
        return output(
            allocation.compare(item.study, library.market(item.fingerprint), item.control)
        )

    @router.get("/lab/allocation/watch")
    def observations():
        with db.txn() as c:
            return output(allocation.watches(c))

    @router.post("/lab/allocation/watch")
    def allocation_watch(item: allocation.Replay):
        tape = library.market(item.fingerprint)
        allocation.compact(item.study, tape)
        with db.txn(write=True) as c:
            return output(allocation.seal(c, item.study, tape), 201)

    @router.get("/lab/allocation/watch/{key}")
    def observation(key: equity.Fingerprint):
        with db.txn() as c:
            watch = allocation.read_watch(c, key)
        return output(allocation.observe(watch, library.market()))

    @router.delete("/lab/allocation/watch/{key}")
    def remove_observation(key: equity.Fingerprint):
        with db.txn(write=True) as c:
            allocation.remove(c, key)
        return output(dict(removed=True))

    return router
