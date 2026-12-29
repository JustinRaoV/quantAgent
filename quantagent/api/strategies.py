"""Strategies endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Query

from .. import backtest, parameters, studies
from ..allocation.practice import Practice, practice
from .responses import output
from .schema import ListedQuote, ParameterText
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api")
    db = services.db
    agent = services.worker
    prices = services.worker.market.prices
    library = services.library
    experiments = services.experiments

    @router.get("/practice")
    def initial_practice():
        return output(practice(Practice()))

    @router.post("/practice")
    def replay_practice(item: Practice):
        return output(practice(item))

    @router.get("/lab")
    def lab():
        with db.txn() as c:
            saved = studies.studies(c)
        return output(
            {
                "studies": saved,
                "equity_ready": (library.root / "current").is_file(),
                "optimization_ready": experiments.ready(),
                **prices.inventory(),
            }
        )

    @router.post("/lab/history")
    def fetch_history(item: ListedQuote):
        return output(prices.refresh(agent.provider, item.symbol))

    @router.post("/lab/parameters")
    def validate_parameters(item: ParameterText):
        return output(parameters.read(item.content).model_dump(mode="json"))

    @router.post("/lab/backtest")
    def run_simulation(item: studies.Study):
        try:
            return output(backtest.simulate(item, prices))
        except backtest.Coverage as e:
            return output({"error": str(e), "available": e.dates}, 422)

    @router.post("/lab/studies")
    def new_study(item: studies.Study):
        with db.txn(write=True) as c:
            return output(studies.save(c, item), 201)

    @router.put("/lab/studies/{key}")
    def update_study(key: studies.StudyId, item: studies.Study, version: int = Query(ge=1)):
        with db.txn(write=True) as c:
            return output(studies.save(c, item, key, version))

    @router.delete("/lab/studies/{key}")
    def delete_study(key: studies.StudyId, version: int = Query(ge=1)):
        with db.txn(write=True) as c:
            studies.remove(c, key, version)
        return output({"deleted": key})

    return router
