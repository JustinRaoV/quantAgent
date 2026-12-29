"""Persisted schedule and job transitions. One owner process per data directory."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import Field, model_validator

from .analytics import portfolio
from .db import TZ, Problem, audit, dump, now, rows, single, today
from .equity.spec import Basket, Mandate
from .market import supports
from .memory import latest_mark
from .rebalance import month_key, monthly, quote_book, quote_slot, remaining_cash
from .strategy import GOLD, StrategyId, strategies, strategy
from .studies import Study
from .types import LISTED_ETF, Model, Name, Scenario, Symbol, Unit


class Experiment(Model):
    study: Study | Mandate | Basket
    fingerprints: dict[Symbol, Annotated[str, Field(pattern="^[0-9a-f]{64}$")]] = Field(
        max_length=24
    )

    @model_validator(mode="after")
    def complete(self) -> Self:
        keys = ["PANEL"] if isinstance(self.study, (Mandate, Basket)) else self.study.symbols
        if sorted(self.fingerprints) != keys:
            raise ValueError("回测数据来源不完整，请重新运行")
        return self


class Request(Model):
    strategy_id: StrategyId = "main"
    mode: Literal[
        "ask", "brief", "research", "risk", "review", "sync", "watch", "backtest", "etf", "stock"
    ] = "ask"
    question: str = Field("", max_length=1400)
    symbols: list[Symbol] = Field(default_factory=list, max_length=8)
    online: bool = False
    plan_only: bool = False
    use_model: bool = True
    parent: str | None = Field(None, max_length=64)
    scenario: Scenario | None = None
    experiment: Experiment | None = None
    trigger: Literal["above", "below"] | None = None
    threshold: Unit | None = None
    premium_limit: Decimal | None = Field(
        None, ge=-99, le=999, decimal_places=2, allow_inf_nan=False
    )

    @model_validator(mode="after")
    def check(self) -> Self:
        if (self.mode == "backtest") != bool(self.experiment):
            raise ValueError("请从回测结果发起策略复核")
        if self.experiment and (self.symbols or self.online or self.scenario):
            raise ValueError("策略复核只使用当前回测参数和本地历史行情")
        if self.mode == "stock":
            if (
                not 1 <= len(self.symbols) <= 6
                or self.online
                or self.scenario
                or self.trigger
                or self.threshold is not None
                or any(not re.fullmatch(r"[0-9]{6}\.(?:SH|SZ|BJ)", s) for s in self.symbols)
            ):
                raise ValueError("股票复核只读取一至六只沪深北股票的本机公开资料")
        if self.mode == "etf":
            if not 1 <= len(self.symbols) <= 6 or self.scenario or self.threshold is not None:
                raise ValueError("ETF 复核仅支持一至六只场内基金")
            if any(not re.fullmatch(LISTED_ETF, s) for s in self.symbols):
                raise ValueError("请使用沪深 ETF 证券代码")
            if self.premium_limit is not None:
                if not self.trigger or len(self.symbols) != 1 or not self.online or self.parent:
                    raise ValueError("折溢价提醒需指定一个标的、触发方向并允许更新行情")
                self.use_model = False
            elif self.trigger or self.online:
                raise ValueError("ETF 研究使用本机缓存，请先在行情页更新资料")
        elif self.premium_limit is not None:
            raise ValueError("折溢价阈值只用于 ETF 监控")
        if self.mode == "ask" and not self.question:
            raise ValueError("请填写研究问题")
        if self.mode == "research" and not self.symbols:
            raise ValueError("请选择研究标的")
        if self.mode == "watch" and (
            len(self.symbols) != 1 or not self.trigger or not self.threshold
        ):
            raise ValueError("价格监控需要一个标的、方向和价格")
        if self.plan_only and (self.mode != "sync" or self.symbols):
            raise ValueError("按计划更新只读取本计划代码，不能另选标的")
        if self.mode == "sync" and not self.online:
            raise ValueError("行情同步需要允许查询公开数据")
        if self.mode in ("watch", "sync"):
            self.use_model = False
        if len(set(self.symbols)) != len(self.symbols):
            raise ValueError("请勿重复选择标的")
        return self


class Schedule(Model):
    frequency: Literal["hourly", "daily", "weekdays", "weekly"]
    time: str = Field(default="18:30", pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")
    weekday: int = Field(default=0, ge=0, le=6)


class Task(Model):
    title: Name
    request: Request
    schedule: Schedule


def next_time(schedule: Schedule, after: datetime):
    local = after.astimezone(TZ)
    hour, minute = map(int, schedule.time.split(":"))
    if schedule.frequency == "hourly":
        due = local.replace(minute=minute, second=0, microsecond=0)
        if due <= local:
            due += timedelta(hours=1)
    else:
        due = local.replace(hour=hour, minute=minute, second=0, microsecond=0)
        while (
            due <= local
            or (schedule.frequency == "weekdays" and due.weekday() >= 5)
            or (schedule.frequency == "weekly" and due.weekday() != schedule.weekday)
        ):
            due += timedelta(days=1)
    return due.astimezone(UTC).isoformat(timespec="seconds")


def resolve(c, item: Request):
    if item.parent:
        prev = single(
            c,
            "SELECT request FROM runs WHERE id=? AND state IN ('done','partial')",
            (item.parent,),
            "找不到可追问的研究",
        )
        item.strategy_id = json.loads(prev["request"]).get("strategy_id", "main")
    if item.strategy_id != "main":
        strategy(c, item.strategy_id)
    if item.mode in ("etf", "stock"):
        return item
    assets = rows(c, "SELECT * FROM instruments ORDER BY symbol")
    available = {a["symbol"] for a in assets}
    if not item.symbols and item.mode not in ("sync", "brief", "backtest"):
        q = item.question.upper()

        def mentioned(asset):
            token = asset["symbol"]
            n = asset["name"].upper()
            return (len(n) >= 2 and n in q) or re.search(
                r"(?<![A-Z0-9])" + re.escape(token) + r"(?![A-Z0-9])", q
            )

        item.symbols = [a["symbol"] for a in assets if mentioned(a)][:8]
        if not item.symbols and item.parent:
            item.symbols = json.loads(prev["request"])["symbols"]
    if set(item.symbols) - available:
        raise Problem("研究对象尚未登记，请在账户持仓的「标的与报价」中添加")
    return item


def schedule_task(c, item: Task):
    if item.request.mode == "stock":
        raise Problem("请从行情页选择股票并复核最新一批公开资料")
    if item.request.experiment:
        raise Problem("历史回测复核无需重复定时运行")
    if item.request.mode == "etf" and item.request.premium_limit is None:
        raise Problem("请明确设置要监控的 ETF 和折溢价阈值")
    if item.request.parent:
        raise Problem("周期任务请使用独立问题")
    resolve(c, item.request)
    r = c.execute(
        """INSERT INTO tasks(title,request,schedule,next_run,created) VALUES(?,?,?,?,?)""",
        (
            item.title,
            dump(item.request.model_dump()),
            dump(item.schedule.model_dump()),
            next_time(item.schedule, datetime.now(UTC)),
            now(),
        ),
    )
    audit(c, "task.add", {"id": r.lastrowid})
    return r.lastrowid


def change_task(c, key, action):
    task = single(c, "SELECT * FROM tasks WHERE id=? AND archived IS NULL", (key,))
    if action == "run":
        return enqueue(c, Request.model_validate_json(task["request"]), task_id=key)
    if action == "resume":
        due = next_time(Schedule.model_validate_json(task["schedule"]), datetime.now(UTC))
        c.execute("UPDATE tasks SET enabled=1,next_run=? WHERE id=?", (due, key))
    elif action in ("pause", "archive"):
        c.execute(
            "UPDATE tasks SET enabled=0,archived=? WHERE id=?",
            (now() if action == "archive" else None, key),
        )
        for run in rows(
            c, "SELECT id FROM runs WHERE task_id=? AND state IN ('queued','running')", (key,)
        ):
            cancel(c, run["id"])
        for prefix in ("threshold:", "task:", "failure:"):
            close_alert(c, prefix + str(key))
    else:
        raise Problem("无此任务操作")
    audit(c, "task." + action, {"id": key})


def enqueue(c, item: Request, task_id=None, slot=None):
    resolve(c, item)
    if (
        task_id
        and c.execute(
            """SELECT 1 FROM runs WHERE task_id=? AND state IN ('queued','running','cancelling')""",
            (task_id,),
        ).fetchone()
    ):
        raise Problem("这项监控已有任务在执行")
    key = uuid4().hex
    ts = now()
    c.execute(
        """INSERT INTO runs(id,request,state,created,ready,task_id,slot,parent)
            VALUES(?,?,'queued',?,?,?,?,?)""",
        (key, dump(item.model_dump()), ts, ts, task_id, slot, item.parent),
    )
    return key


def queue_due(c, clock: datetime):
    stamp = clock.astimezone(UTC).isoformat(timespec="seconds")
    count = 0
    for task in rows(
        c, "SELECT * FROM tasks WHERE enabled=1 AND archived IS NULL AND next_run<=?", (stamp,)
    ):
        schedule = Schedule.model_validate_json(task["schedule"])
        if not c.execute(
            "SELECT 1 FROM runs WHERE task_id=? AND state IN ('queued','running','cancelling')",
            (task["id"],),
        ).fetchone():
            enqueue(c, Request.model_validate_json(task["request"]), task["id"], task["next_run"])
            count += 1
        # A long shutdown coalesces missed occurrences into one current run.
        c.execute(
            "UPDATE tasks SET next_run=? WHERE id=?", (next_time(schedule, clock), task["id"])
        )
    return count


def recover(c):
    ts = now()
    c.execute("UPDATE steps SET state='interrupted',finished=? WHERE state='running'", (ts,))
    c.execute("UPDATE runs SET state='cancelled',finished=? WHERE state='cancelling'", (ts,))
    c.execute(
        "UPDATE runs SET state='failed',finished=?,error='进程多次中断，请手动重试' WHERE state='running' AND attempts>=3",
        (ts,),
    )
    c.execute("UPDATE runs SET state='queued',ready=?,plan=NULL WHERE state='running'", (ts,))


def claim(c):
    row = c.execute(
        """UPDATE runs SET state='running',started=?,attempts=attempts+1,error=NULL
           WHERE id=(SELECT id FROM runs WHERE state='queued' AND ready<=? ORDER BY ready,rowid LIMIT 1)
           RETURNING *""",
        (now(), now()),
    ).fetchone()
    return dict(row) if row else None


def cancel(c, key):
    state = single(c, "SELECT state FROM runs WHERE id=?", (key,))["state"]
    if state == "queued":
        c.execute("UPDATE runs SET state='cancelled',finished=? WHERE id=?", (now(), key))
    elif state == "running":
        c.execute("UPDATE runs SET state='cancelling' WHERE id=?", (key,))
    elif state not in ("cancelled", "cancelling"):
        raise Problem("已结束的任务不能取消")


def alert(c, key, title, body, level, run_id=None):
    # Showing an existing alert after a restart is not a new observation.
    ts = now()
    c.execute(
        """INSERT INTO alerts(key,title,body,level,created,updated,run_id)
                 VALUES(?,?,?,?,?,?,?) ON CONFLICT(key) WHERE resolved IS NULL DO UPDATE SET
                 title=excluded.title,body=excluded.body,level=excluded.level,
                 run_id=COALESCE(excluded.run_id,alerts.run_id),updated=excluded.updated,
                 seen=CASE WHEN alerts.level!=excluded.level OR alerts.title!=excluded.title
                           THEN NULL ELSE alerts.seen END
                 WHERE alerts.title != excluded.title OR alerts.body != excluded.body
                    OR alerts.level != excluded.level
                    OR (excluded.run_id IS NOT NULL AND alerts.run_id IS NOT excluded.run_id)""",
        (key, title, body, level, ts, ts, run_id),
    )


def close_alert(c, key):
    c.execute("UPDATE alerts SET resolved=? WHERE key=? AND resolved IS NULL", (now(), key))


def plan_quotes(c, config, month):
    """At most one batch per month. Never widen an empty symbol list to the watchlist."""
    active = bool(month and not month["closed"] and config.get("update_quotes"))
    strategy_id = (config or {}).get("id", "main")
    slot = quote_slot(strategy_id, month["plan"]["month"]) if active else None
    targets = (
        sorted(
            {
                route["symbol"]
                for route in config.get("routes", [])
                if route["symbol"] != GOLD
                and supports({"symbol": route["symbol"], "category": "etf"}, "quotes")
            }
        )
        if active
        else []
    )
    for row in rows(
        c,
        """SELECT id,slot,request FROM runs WHERE slot LIKE 'plan-quotes/%'
                AND state IN ('queued','running')""",
    ):
        request = json.loads(row["request"])
        if request.get("strategy_id", "main") != strategy_id:
            continue
        if slot != row["slot"] or not set(request["symbols"]).issubset(targets):
            cancel(c, row["id"])
    if not targets or c.execute("SELECT 1 FROM runs WHERE slot=?", (slot,)).fetchone():
        return
    for index in range(0, len(targets), 8):
        enqueue(
            c,
            Request(
                mode="sync",
                strategy_id=strategy_id,
                online=True,
                symbols=targets[index : index + 8],
                question=f"{config.get('name', '')} · {month['plan']['month']} 月度行情核对",
            ),
            slot=slot,
        )
    audit(
        c,
        "month.quotes",
        {"month": month["plan"]["month"], "symbols": targets, "strategy_id": strategy_id},
    )


def reconcile(c, snapshot=None):
    """Refresh active conditions, preserve acknowledgements, reopen after recovery."""
    snapshot = snapshot or portfolio(c)
    active = {}
    asof = today()
    book = None
    proposals = []
    for config in strategies(c):
        month = None
        if config.enabled and config.channels and asof.day >= config.day_of_month:
            book = book or quote_book(c, asof)
            month = monthly(c, asof, config=config, book=book)
        if month and not month["closed"]:
            plan = month["plan"]
            if plan.get("reserve") and plan["orders"] and plan["projected_cash"] is not None:
                proposals.append(plan)
            reason = plan["missing"] or plan["warnings"]
            title = {
                "waiting": "待补资料",
                "limited": "有交易限制",
                "ready": "清单待复核",
                "balanced": "无需调整",
            }[plan["status"]]
            active[month_key(config.id, plan["month"])] = (
                f"{config.name} · {plan['month']} · {title}",
                reason[0]
                if reason
                else f"本月有 {len(plan['orders'])} 笔参考调整。尚未向任何账户提交委托。",
                "watch" if reason else "info",
            )
        plan_quotes(c, config.model_dump(), month)
    if len(proposals) > 1:
        # Apply all balance changes to one copy of each account. Do not add full-book totals.
        combined = {}
        for plan in proposals:
            for fund in plan["funds"]:
                changes = combined.setdefault(
                    fund["account"], {"start": Decimal(0), "remaining": Decimal(0)}
                )
                changes["start"] += Decimal(fund["start"])
                changes["remaining"] += Decimal(fund["remaining"])
        cash = remaining_cash(book, combined, (asof - timedelta(days=5)).isoformat())
        reserve = Decimal(proposals[0]["reserve"])
        if cash is not None and cash < reserve:
            active["risk:strategy_reserve"] = (
                "多策略合计可能低于现金储备线",
                f"合并本月 {len(proposals)} 份待复核清单后，预计全账本现金 ¥{cash:,.2f}，低于储备线 ¥{reserve:,.2f}。请减少投入再复核。",
                "high",
            )
    for issue in snapshot["risks"]:
        active["risk:" + issue["key"]] = (issue["title"], issue["body"], issue["level"])
    for note in rows(
        c,
        "SELECT id,review,content FROM notes WHERE kind='decision' AND archived IS NULL AND closed IS NULL AND review<=?",
        (today().isoformat(),),
    ):
        active["review:" + str(note["id"])] = (
            "决定到期，等待复核",
            f"{note['review']} · {note['content'][:140]}",
            "watch",
        )
    for task in rows(c, "SELECT id,title,request FROM tasks WHERE enabled=1 AND archived IS NULL"):
        req = Request.model_validate_json(task["request"])
        if req.mode != "watch":
            continue
        s = req.symbols[0]
        q = latest_mark(c, s)
        if not q or q["day"] < (today() - timedelta(days=5)).isoformat():
            active[f"threshold:{task['id']}"] = (
                f"{s} 监控缺少近期报价",
                "请更新价格，过期报价不会触发条件。",
                "info",
            )
            continue
        price = Decimal(q["price"])
        above = req.trigger == "above"
        if price >= req.threshold if above else price <= req.threshold:
            active[f"threshold:{task['id']}"] = (
                task["title"],
                f"{s} · {q['day']} 报价 {price:f} 已{'达到或高于' if above else '达到或低于'} {req.threshold:f}。来源为{q['source']}。",
                "watch",
            )
    for r in rows(
        c,
        "SELECT key FROM alerts WHERE resolved IS NULL AND (key LIKE 'risk:%' OR key LIKE 'review:%' OR key LIKE 'threshold:%' OR key LIKE 'month:%')",
    ):
        if r["key"] not in active:
            close_alert(c, r["key"])
    for k, v in active.items():
        alert(c, k, *v)


def read_run(c, key):
    item = single(c, "SELECT * FROM runs WHERE id=?", (key,))
    for field in ("request", "plan", "report"):
        if item[field]:
            item[field] = json.loads(item[field])
    item["steps"] = rows(c, "SELECT * FROM steps WHERE run_id=? ORDER BY id", (key,))
    for step in item["steps"]:
        step["args"] = json.loads(step["args"])
        step["result"] = json.loads(step["result"]) if step["result"] else None
    return item
