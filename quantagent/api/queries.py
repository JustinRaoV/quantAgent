"""Read models shared by the account, research and workspace routes."""

from __future__ import annotations

import json

from .. import __version__, connections, memory, rebalance, strategy
from ..analytics import portfolio
from ..db import rows, setting, today
from ..market import supports
from ..research import TOOLS


def quotes(c, symbol, limit=1000):
    return rows(
        c,
        """SELECT * FROM marks WHERE symbol=? AND voided IS NULL AND day<=?
                  ORDER BY day DESC,manual DESC,id DESC LIMIT ?""",
        (symbol, today().isoformat(), limit),
    )


def latest(c):
    by_symbol = {}
    for item in rows(
        c,
        """SELECT * FROM (SELECT m.*, row_number() OVER(PARTITION BY symbol
                     ORDER BY day DESC,manual DESC,id DESC) AS rank FROM marks m
                     WHERE voided IS NULL AND day<=?) WHERE rank=1""",
        (today().isoformat(),),
    ):
        by_symbol[item["symbol"]] = item
    return by_symbol


def list_runs(c, limit=60, offset=0):
    data = rows(
        c,
        """SELECT id,request,state,created,started,finished,engine,parent,task_id,
                   error,ready,attempts,slot FROM runs ORDER BY rowid DESC LIMIT ? OFFSET ?""",
        (limit, offset),
    )
    for run in data:
        run["request"] = json.loads(run["request"])
    return data


def dashboard(c, worker, strategy_id="main"):
    snapshot = portfolio(c)
    for account in snapshot["accounts"]:
        account["provider"] = setting(c, f"provider:{account['id']}")
    marks = latest(c)
    assets = rows(c, "SELECT * FROM instruments ORDER BY watching DESC,symbol")
    for a in assets:
        a["quote"] = marks.get(a["symbol"])
        a["online"] = supports(a, "quotes")
    tasks = rows(c, "SELECT * FROM tasks WHERE archived IS NULL ORDER BY enabled DESC,next_run")
    for task in tasks:
        task["request"] = json.loads(task["request"])
        task["schedule"] = json.loads(task["schedule"])
    runs = list_runs(c)
    notes = memory.active_notes(c)
    alerts = rows(
        c,
        """SELECT * FROM alerts WHERE resolved IS NULL
                      ORDER BY seen IS NULL DESC,level='high' DESC,level='watch' DESC,updated DESC""",
    )
    configs = strategy.strategies(c)
    config = next((item for item in configs if item.id == strategy_id), None)
    if config is None:
        config = configs[0] if configs else strategy.strategy(c)
    if config.archived:
        config = next((item for item in configs if not item.archived), config)
    channels, routes = strategy.statement_scope(configs, config.id)
    months = [m for item in configs for m in rebalance.history(c, item.id)]
    return {
        "strategy": config.model_dump(),
        "strategies": [s.model_dump() for s in configs],
        "checks": strategy.channel_checks(c, channels, routes),
        "statement_routes": [r.model_dump() for r in routes],
        "plan": rebalance.calculate(c, config=config),
        "months": sorted(months, key=lambda m: (m["plan"]["month"], m["updated"]), reverse=True),
        "portfolio": snapshot,
        "assets": assets,
        "quotes": marks,
        "notes": notes,
        "runs": runs,
        "tasks": tasks,
        "alerts": alerts,
        "today": today(),
        "tools": TOOLS,
        "status": {
            "model": worker.model.name if worker.model.available else None,
            "worker": worker.worker.is_alive(),
            "last_tick": worker.last_tick,
            "clock_error": bool(worker.last_error),
            "vision": connections.vision_available(),
            "version": __version__,
            "directory": str(worker.db.folder),
            "backup": setting(c, "last_backup"),
            "revision": c.execute("SELECT IFNULL(MAX(id),0) FROM log").fetchone()[0],
        },
    }
