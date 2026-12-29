"""Research endpoints."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Query

from .. import jobs, memory
from ..db import Problem
from .queries import list_runs
from .responses import output
from .schema import Outcome
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api")
    db = services.db
    agent = services.worker
    prices = services.worker.market.prices
    universe = services.universe

    @router.post("/notes")
    def note(item: memory.Note):
        with db.txn(write=True) as c:
            key = memory.create_note(c, item)
            jobs.reconcile(c)
        return output({"id": key}, 201)

    @router.post("/notes/{key}/review")
    def review(key: int, item: Outcome):
        with db.txn(write=True) as c:
            memory.conclude(c, key, item.outcome)
            jobs.reconcile(c)
        return output({"id": key})

    @router.post("/notes/{key}/archive")
    def archive(key: int):
        with db.txn(write=True) as c:
            memory.forget(c, key)
            jobs.reconcile(c)
        return output({"id": key})

    @router.post("/runs")
    def ask(item: jobs.Request):
        if item.mode == "stock":
            if any(universe.find(s)["kind"] != "stock" for s in item.symbols):
                raise Problem("股票复核只支持当前在市股票")
        if item.mode == "etf":
            for symbol in item.symbols:
                prices.get(symbol)
        with db.txn(write=True) as c:
            key = jobs.enqueue(c, item)
        agent.wakeup.set()
        return output({"id": key}, 202)

    @router.get("/runs")
    def past_runs(offset: int = Query(0, ge=0)):
        with db.txn() as c:
            return output(list_runs(c, 60, offset))

    @router.get("/runs/{key}")
    def run(key: str):
        with db.txn() as c:
            return output(jobs.read_run(c, key))

    @router.post("/runs/{key}/cancel")
    def stop(key: str):
        with db.txn(write=True) as c:
            jobs.cancel(c, key)
        return output({"id": key})

    @router.post("/tasks")
    def schedule(item: jobs.Task):
        if item.request.mode == "etf":
            for symbol in item.request.symbols:
                prices.get(symbol)
        with db.txn(write=True) as c:
            key = jobs.schedule_task(c, item)
            jobs.reconcile(c)
        return output({"id": key}, 201)

    @router.post("/tasks/{key}/{action}")
    def change(key: int, action: Literal["pause", "resume", "archive", "run"]):
        with db.txn(write=True) as c:
            run_id = jobs.change_task(c, key, action)
            jobs.reconcile(c)
        agent.wakeup.set()
        return output({"id": run_id})

    @router.post("/alerts/{key}/seen")
    def seen(key: int):
        from ..db import now

        with db.txn(write=True) as c:
            c.execute("UPDATE alerts SET seen=? WHERE id=? AND seen IS NULL", (now(), key))
        return output({"id": key})

    return router
