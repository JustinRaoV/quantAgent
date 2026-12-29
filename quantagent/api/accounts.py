"""Accounts endpoints."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Query, Response
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from .. import jobs, ledger, rebalance, strategy
from ..db import Problem, audit, rows, save_setting, single, today
from ..imports import FIELDS, QUOTE_FIELDS, csv_text, export, import_csv
from ..types import Entry, Instrument, Price, Symbol
from .queries import quotes
from .responses import output
from .schema import Correction, Import, NewAccount, NewEntry, Rename, UpdateAsset, Watch
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api")
    db = services.db

    @router.post("/accounts")
    def new_account(item: NewAccount):
        with db.txn(write=True) as c:
            if item.provider == "cib" and item.currency != "CNY":
                raise Problem("兴业积存金账户应以人民币计价")
            key = ledger.account(c, item)
            if item.provider and (not item.attach or not strategy.strategies(c)):
                save_setting(c, f"provider:{key}", item.provider)
            elif item.provider:
                cfg = strategy.strategy(c, item.strategy_id)
                if cfg.archived:
                    raise Problem("请先恢复策略，或仅添加记账账户")
                cfg.channels.append(strategy.Channel(account=key, provider=item.provider))
                strategy.configure(c, strategy.Strategy.model_validate(cfg.model_dump()))
            if item.balance:
                ledger.add_entry(
                    c,
                    Entry(
                        account=key,
                        kind="deposit",
                        day=item.day,
                        amount=item.balance,
                        ref="initial",
                        note="期初现金",
                    ),
                )
            jobs.reconcile(c)
        return output({"id": key}, 201)

    @router.put("/accounts/{key}")
    def rename_account(key: int, item: Rename):
        with db.txn(write=True) as c:
            if not c.execute("UPDATE accounts SET name=? WHERE id=?", (item.name, key)).rowcount:
                raise Problem("账户不存在")
            audit(c, "account.rename", {"id": key})
        return output({"id": key})

    @router.post("/assets")
    def new_asset(item: Instrument):
        with db.txn(write=True) as c:
            ledger.instrument(c, item)
        return output({"symbol": item.symbol}, 201)

    @router.put("/assets/{symbol}")
    def update_asset(symbol: Symbol, item: UpdateAsset):
        with db.txn(write=True) as c:
            if not c.execute(
                "UPDATE instruments SET name=?,maturity=? WHERE symbol=?",
                (item.name, item.maturity.isoformat() if item.maturity else None, symbol),
            ).rowcount:
                raise Problem("标的不存在")
            audit(c, "instrument.update", {"symbol": symbol})
            jobs.reconcile(c)
        return output({"symbol": symbol})

    @router.put("/assets/{symbol}/watch")
    def watch_asset(symbol: Symbol, item: Watch):
        with db.txn(write=True) as c:
            if not c.execute(
                "UPDATE instruments SET watching=? WHERE symbol=?", (int(item.watching), symbol)
            ).rowcount:
                raise Problem("标的不存在")
            audit(c, "instrument.watch", {"symbol": symbol, "watching": item.watching})
        return output({"symbol": symbol})

    @router.get("/entries")
    def list_entries(
        offset: int = Query(0, ge=0),
        limit: int = Query(100, ge=1, le=500),
        account: int | None = None,
        symbol: Symbol | None = None,
    ):
        with db.txn() as c:
            criteria = "WHERE (? IS NULL OR account=? OR destination=?) AND (? IS NULL OR symbol=?)"
            bind = (account, account, account, symbol, symbol)
            total = c.execute("SELECT COUNT(*) FROM entries " + criteria, bind).fetchone()[0]
            items = rows(
                c,
                "SELECT e.*,a.currency FROM entries e JOIN accounts a ON a.id=e.account "
                + criteria
                + " ORDER BY e.day DESC,e.id DESC LIMIT ? OFFSET ?",
                (*bind, limit, offset),
            )
            for row in items:
                row["gross"] = (
                    ledger.money(
                        ledger.D(row["quantity"]) * ledger.D(row["price"]), row["currency"]
                    )
                    if row["kind"] in {"buy", "sell"}
                    else None
                )
            return output({"items": items, "total": total})

    @router.post("/entries")
    def new_entry(item: NewEntry):
        with db.txn(write=True) as c:
            if item.asset:
                if item.symbol != item.asset.symbol:
                    raise Problem("流水与标的代码不一致")
                if not c.execute(
                    "SELECT 1 FROM instruments WHERE symbol=?", (item.symbol,)
                ).fetchone():
                    ledger.instrument(c, item.asset)
                else:
                    known = single(c, "SELECT * FROM instruments WHERE symbol=?", (item.symbol,))
                    if any(known[k] != v for k, v in item.asset.model_dump(mode="json").items()):
                        raise Problem("该标的代码已存在，请使用已登记的标的")
            record = Entry.model_validate(item.model_dump(exclude={"asset", "link"}))
            key, added = ledger.add_entry(c, record)
            if item.link:
                rebalance.record_fill(
                    c,
                    item.link.month,
                    item.link.revision,
                    key,
                    record,
                    strategy_id=item.link.strategy_id,
                )
            jobs.reconcile(c)
        return output({"id": key, "added": added}, 201 if added else 200)

    @router.post("/entries/{key}/void")
    def void(key: int, item: Correction):
        with db.txn(write=True) as c:
            ledger.void_entry(c, key, item.reason)
            jobs.reconcile(c)
        return output({"id": key})

    @router.get("/prices/{symbol}")
    def list_prices(symbol: Symbol):
        with db.txn() as c:
            docs = rows(
                c,
                "SELECT * FROM documents WHERE symbol=? ORDER BY day DESC,id DESC LIMIT 50",
                (symbol,),
            )
            for d in docs:
                d["content"] = json.loads(d["content"])
            return output({"marks": quotes(c, symbol), "documents": docs})

    @router.post("/prices")
    def add_price(item: Price):
        with db.txn(write=True) as c:
            changed = ledger.mark(c, item)
            jobs.reconcile(c)
        return output({"added": changed})

    @router.post("/prices/{key}/void")
    def void_price(key: int):
        with db.txn(write=True) as c:
            ledger.void_mark(c, key)
            jobs.reconcile(c)
        return output({"id": key})

    @router.post("/import")
    def load_csv(item: Import):
        result = import_csv(db, item.text, prices=item.prices, confirm=item.confirm)
        if result["committed"]:
            with db.txn(write=True) as c:
                jobs.reconcile(c)
        return output(result)

    @router.get("/export")
    def csv_download(kind: Literal["entries", "template", "prices"] = "entries"):
        with db.txn() as c:
            data = (
                export(c)
                if kind == "entries"
                else csv_text([], FIELDS if kind == "template" else QUOTE_FIELDS)
            )
        return Response(
            data,
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{kind}.csv"'},
        )

    @router.get("/backup")
    def backup():
        from ..db import now

        temp = Path(tempfile.mkdtemp(prefix="quantagent-"))
        path = temp / "backup.sqlite3"

        def cleanup():
            path.unlink(missing_ok=True)
            temp.rmdir()

        try:
            db.backup(path)
            with db.txn(write=True) as c:
                save_setting(c, "last_backup", now())
            return FileResponse(
                path,
                filename="quantagent-" + str(today()) + ".sqlite3",
                media_type="application/octet-stream",
                background=BackgroundTask(cleanup),
            )
        except Exception:
            cleanup()
            raise

    @router.get("/log")
    def events():
        with db.txn() as c:
            return output(rows(c, "SELECT * FROM log ORDER BY id DESC LIMIT 150"))

    return router
