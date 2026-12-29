"""Workspace endpoints."""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter

from .. import connections, strategy
from ..analytics import portfolio, simulate
from ..types import Scenario
from .queries import dashboard
from .responses import output
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api")
    db = services.db
    agent = services.worker
    experiments = services.experiments
    preview = services.preview

    @router.get("/state")
    def state(strategy_id: strategy.StrategyId = "main"):
        with db.txn() as c:
            desk = dashboard(c, agent, strategy_id)
            desk["status"]["container"] = services.container
            desk["status"]["client_handoff"] = services.client_handoff
            desk["status"]["vision"] = (
                not (services.container or preview) and connections.vision_available()
            )
            desk["status"]["password_set"] = services.signin.configured
            if preview:
                desk["status"]["preview"] = preview
            desk["status"]["allocation_ready"] = experiments.ready("allocation")
            return output(desk)

    @router.get("/portfolio")
    def real_portfolio(asof: date | None = None):
        with db.txn() as c:
            return output(portfolio(c, asof))

    @router.post("/scenario")
    def scenario(item: Scenario):
        with db.txn() as c:
            return output(simulate(portfolio(c), item))

    return router
