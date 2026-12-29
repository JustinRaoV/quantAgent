"""Plans endpoints."""

from __future__ import annotations

from uuid import uuid4

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse

from .. import connections, jobs, ledger, rebalance, statement_reader, strategy
from ..db import Problem, audit, save_setting, setting
from ..types import Policy
from .resources import QMT_HELPER
from .responses import output
from .schema import MonthReview, PlanConfig, Quick
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api")
    db = services.db

    @router.get("/clients")
    def clients():
        if services.container or services.preview:
            return output({})
        return output(connections.clients())

    @router.post("/clients/{client}")
    def launch(client: str):
        if not services.client_handoff:
            raise Problem("请直接使用券商官方客户端登录")
        return output(connections.launch(client))

    @router.get("/qmt-statement")
    def qmt_helper():
        return FileResponse(
            QMT_HELPER,
            media_type="application/octet-stream",
            filename="qmt_statement.py",
        )

    @router.post("/lots")
    def trial(item: rebalance.LotTrial):
        with db.txn() as c:
            return output(rebalance.lots(strategy.strategy(c, item.strategy_id), item))

    @router.post("/strategies")
    @router.put("/strategy")
    def change_plan(item: PlanConfig, request: Request):
        creating = request.method == "POST"
        with db.txn(write=True) as c:
            for asset in item.instruments:
                if asset.symbol not in {r.symbol for r in item.routes}:
                    raise Problem("请只添加已绑定的标的")
                ledger.instrument(c, asset)
            config = strategy.Strategy.model_validate(item.model_dump(exclude={"instruments"}))
            if creating:
                config.id = uuid4().hex if setting(c, "strategy") is not None else "main"
                config.version = 0
                config.enabled = config.archived = config.update_quotes = False
            strategy.configure(c, config, creating=creating and config.id != "main")
            jobs.reconcile(c)
        return output(
            {"saved": True, "id": config.id, "version": config.version}, 201 if creating else 200
        )

    @router.post("/statement/parse")
    def read_statement(item: statement_reader.Input):
        raw = statement_reader.recognize(item.image) if item.image else item.text
        with db.txn() as c:
            return output(
                statement_reader.parse(
                    c, item.account, raw, "vision" if item.image else "paste", item.strategy_id
                )
            )

    @router.post("/statement")
    def verify_account(item: strategy.Statement):
        with db.txn(write=True) as c:
            result = strategy.statement(c, item)
            if result["saved"]:
                jobs.reconcile(c)
            return output(result)

    @router.post("/estimate")
    def estimate(item: Quick):
        with db.txn() as c:
            return output(
                rebalance.amounts(
                    item.values, item.cash, strategy.strategy(c, item.strategy_id).targets
                )
            )

    @router.post("/month/review")
    def review_month(item: MonthReview):
        with db.txn(write=True) as c:
            result = rebalance.close_month(
                c, item.revision, item.note, remember=item.remember, strategy_id=item.strategy_id
            )
            jobs.reconcile(c)
            return output(result)

    @router.put("/policy")
    def policy(item: Policy):
        with db.txn(write=True) as c:
            save_setting(c, "policy", item.model_dump())
            audit(c, "policy.update", item.model_dump())
            jobs.reconcile(c)
        return output({"saved": True})

    return router
