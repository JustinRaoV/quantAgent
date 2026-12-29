"""Loopback HTTP boundary. Same-origin UI + one ephemeral launch token."""

from __future__ import annotations

import json
import secrets
import sqlite3
import tempfile
from contextlib import asynccontextmanager, nullcontext
from datetime import date
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import FastAPI, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import Field
from starlette.background import BackgroundTask

from . import (
    __version__,
    backtest,
    connections,
    jobs,
    ledger,
    listings,
    memory,
    parameters,
    rebalance,
    statement_reader,
    strategy,
    studies,
    substitution,
)
from .allocation import service as allocation
from .analytics import portfolio, simulate
from .db import Database, Problem, audit, dump, rows, save_setting, setting, single, today
from .equity import service as equity
from .equity import spec as mandates
from .equity import trials
from .equity.diagnostics import diagnose
from .equity.simulation import simulate as mixed_simulation
from .equity.verification import Checkpoint, partition
from .imports import FIELDS, QUOTE_FIELDS, csv_text, export, import_csv
from .market import supports
from .research import TOOLS
from .screen_sync import Refresh
from .types import (
    Account,
    Cash,
    Day,
    Entry,
    Instrument,
    Model,
    Name,
    Policy,
    Price,
    Scenario,
    Symbol,
)
from .universe import Universe
from .worker import Worker

WEB = Path(__file__).resolve().parents[1] / "web" / "dist"


def output(data, status=200):
    # Financial Decimal fields are stringified once, never rounded by JSON encoders.
    return Response(content=dump(data), status_code=status, media_type="application/json")


def problem(detail, status=422):
    return output({"error": detail}, status)


class PlanConfig(strategy.Strategy):
    instruments: list[Instrument] = Field(default_factory=list, max_length=50)


class ParameterText(Model):
    content: str = Field(max_length=parameters.MAX_BYTES)


class FundSearch(Model):
    query: Name


class FundProfile(Model):
    symbol: Symbol


class ListedQuote(Model):
    symbol: rebalance.ListedCode


class MarketWatch(ListedQuote):
    watching: bool


class MarketBatch(Model):
    symbols: list[rebalance.ListedCode] = Field(min_length=1, max_length=40)


class ScreenUpdate(Model):
    mode: Literal["all", "quotes", "profiles", "financials", "history", "valuation", "quarters"]
    kind: Literal["etf", "stock"] = "etf"
    # A substitution experiment can include six alternatives and eleven fixed slots.
    symbols: list[Symbol] = Field(default_factory=list, max_length=17)


class StockWatch(Model):
    symbol: Symbol
    watching: bool


class Quick(Model):
    strategy_id: strategy.StrategyId = "main"
    values: dict[strategy.Bucket, Cash]
    cash: Cash


class MonthReview(Model):
    strategy_id: strategy.StrategyId = "main"
    remember: bool = False
    note: str = Field("", max_length=1000)
    revision: str = Field(pattern="^[a-f0-9]{64}$")


class NewAccount(Account):
    attach: bool = True
    strategy_id: strategy.StrategyId = "main"
    provider: strategy.Provider | None = None
    balance: Cash = Field(default=0, validate_default=True)
    day: Day = Field(default_factory=today)


class PlanLink(Model):
    strategy_id: strategy.StrategyId = "main"
    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")


class NewEntry(Entry):
    asset: Instrument | None = None
    link: PlanLink | None = None


class Correction(Model):
    reason: str = Field(min_length=1, max_length=300)


class Watch(Model):
    watching: bool


class Import(Model):
    text: str = Field(min_length=1, max_length=3000000)
    prices: bool = False
    confirm: str | None = Field(None, min_length=64, max_length=64)


class Outcome(Model):
    outcome: str = Field(min_length=1, max_length=2400)


class UpdateAsset(Model):
    name: Name
    maturity: Day | None = None


class Rename(Model):
    name: Name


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


def create_app(
    db: Database,
    token: str,
    *,
    port=8765,
    worker: Worker | None = None,
    start_worker=True,
    web: Path = WEB,
    publish=None,
    preview: Literal["sample", "empty"] | None = None,
):
    if not token or len(token) < 24:
        raise Problem("访问密钥长度不足")
    agent = worker or Worker(db)
    book = agent.market
    prices = book.prices
    universe = Universe(db.folder)
    sync = Refresh(universe, agent.provider)
    library = equity.Library(db.folder)
    experiments = trials.Trials(library)

    @asynccontextmanager
    async def lifespan(_):
        if start_worker:
            agent.start()
        try:
            with publish() if publish else nullcontext():
                yield
        finally:
            experiments.close()
            library.close()
            sync.close()
            if start_worker:
                agent.close()

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.worker = agent
    app.state.market = book
    app.state.universe = universe
    app.state.screen_sync = sync
    app.state.equity_library = library
    app.state.factor_trials = experiments

    @app.middleware("http")
    async def local_boundary(request: Request, call_next):
        host = request.headers.get("host", "")
        origin = request.headers.get("origin")
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            return problem("服务仅供本机使用", 403)
        if (origin and origin != f"http://{host}") or request.headers.get(
            "sec-fetch-site"
        ) == "cross-site":
            return problem("跨站访问已拒绝", 403)
        if request.url.path.startswith("/api"):
            supplied = request.headers.get("authorization", "").encode()
            if not secrets.compare_digest(supplied, f"Bearer {token}".encode()):
                return problem("请从本机启动器重新打开工作台", 401)
            if preview and request.url.path.startswith(
                ("/api/clients/", "/api/statement", "/api/import")
            ):
                return problem("请勿在开发预览中连接个人账户或导入真实账单", 403)
            if request.method not in ("GET", "HEAD"):
                if request.headers.get("content-type", "").split(";")[0] != "application/json":
                    return problem("请提交 JSON 请求", 415)
                size = request.headers.get("content-length", "")
                if not size.isdecimal() or len(size) > 10 or int(size) > 5_000_000:
                    return problem("请求体过大或缺少长度", 413)
        response = await call_next(request)
        response.headers.update(
            {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "no-referrer",
                "Cross-Origin-Resource-Policy": "same-origin",
                "Cross-Origin-Opener-Policy": "same-origin",
                "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
                "Content-Security-Policy": "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
            }
        )
        return response

    @app.exception_handler(Problem)
    async def invalid(_, exc):
        return problem(str(exc))

    @app.exception_handler(sqlite3.IntegrityError)
    async def conflict(_, exc):
        return problem("记录已存在或关联对象不正确，请核对账户、代码及流水号。", 409)

    @app.exception_handler(sqlite3.OperationalError)
    async def busy(_, exc):
        return problem("无法读写本地账本，请检查磁盘空间或稍后重试。", 503)

    @app.exception_handler(RequestValidationError)
    async def schema_error(_, exc):
        error = exc.errors()[0]
        label = str(error["loc"][-1])
        msg = error["msg"].removeprefix("Value error, ")
        if not any(ord(ch) > 127 for ch in msg):
            msg = (
                FIELDS.get(
                    label,
                    {
                        "review": "复核日期",
                        "url": "资料链接",
                        "threshold": "监控价格",
                        "deadline": "目标日期",
                        "question": "研究问题",
                        "balance": "初始现金",
                        "content": "记录内容",
                    }.get(label, "输入"),
                )
                + "格式不正确，请检查必填项、日期和精度。"
            )
        return problem(msg)

    @app.get("/healthz")
    def health():
        return output({"ok": True})

    @app.get("/api/state")
    def state(strategy_id: strategy.StrategyId = "main"):
        with db.txn() as c:
            desk = dashboard(c, agent, strategy_id)
            if preview:
                desk["status"]["preview"] = preview
            desk["status"]["allocation_ready"] = (experiments.root / "allocation.report").is_file()
            return output(desk)

    @app.get("/api/portfolio")
    def real_portfolio(asof: date | None = None):
        with db.txn() as c:
            return output(portfolio(c, asof))

    @app.post("/api/scenario")
    def scenario(item: Scenario):
        with db.txn() as c:
            return output(simulate(portfolio(c), item))

    @app.get("/api/clients")
    def clients():
        return output(connections.clients())

    @app.post("/api/clients/{client}")
    def launch(client: str):
        return output(connections.launch(client))

    @app.get("/api/qmt-statement")
    def qmt_helper():
        return FileResponse(
            Path(__file__).resolve().parent.parent / "scripts" / "qmt_statement.py",
            media_type="application/octet-stream",
            filename="qmt_statement.py",
        )

    @app.get("/api/screen")
    def screen_status():
        return output({"meta": universe.state(), "job": sync.status()})

    @app.get("/api/screen/list/{kind}")
    def screen_board(kind: Literal["stock", "etf"]):
        result = universe.board(kind)
        with db.txn() as c:
            result["watch"] = setting(c, "market_watch" if kind == "etf" else "stock_watch", [])
        return output(result)

    @app.get("/api/screen/chart/{symbol}")
    def screen_chart(symbol: Symbol):
        return output(universe.details(symbol))

    @app.post("/api/screen/sync")
    def screen_sync(body: ScreenUpdate):
        if body.mode in ("financials", "quarters") and body.kind != "stock":
            raise Problem("股票财报需在股票筛选页更新")
        if body.mode in ("profiles", "valuation") and body.kind != "etf":
            raise Problem("仅 ETF 提供基金资料和指数估值")
        if body.symbols and (body.mode != "history" or len(set(body.symbols)) != len(body.symbols)):
            raise Problem("指定标的仅用于补齐历史，且代码不能重复")
        return output(sync.start(body.mode, body.kind, body.symbols))

    @app.post("/api/screen/stop")
    def screen_stop(_: Model):
        return output(sync.stop())

    @app.post("/api/screen/substitute")
    def screen_substitute(body: substitution.Substitution):
        return output(substitution.compare(body, universe))

    @app.post("/api/screen/prepare")
    def screen_prepare(item: MarketBatch):
        if len(item.symbols) > 12 or len(set(item.symbols)) != len(item.symbols):
            raise Problem("请选择不超过 12 只不同的 ETF")
        issues = []
        for symbol in item.symbols:
            try:
                universe.prepare(symbol, book)
            except (ValueError, OSError) as exc:
                issues.append(
                    {
                        "symbol": symbol,
                        "reason": str(exc) if isinstance(exc, Problem) else "请重新获取资料",
                    }
                )
        return output({"issues": issues})

    @app.post("/api/screen/watch")
    def stock_watch(item: StockWatch):
        if item.watching and universe.find(item.symbol)["kind"] != "stock":
            raise Problem("仅支持目录中的股票")
        with db.txn(write=True) as c:
            watch = setting(c, "stock_watch", [])
            if item.watching and item.symbol not in watch:
                watch.append(item.symbol)
            if not item.watching and item.symbol in watch:
                watch.remove(item.symbol)
            save_setting(c, "stock_watch", watch)
        return output(watch)

    @app.get("/api/markets")
    def market_board():
        with db.txn() as c:
            watch = setting(c, "market_watch", [])
        return output({**book.board(), "watch": watch})

    @app.post("/api/markets/watch")
    def market_watch(item: MarketWatch):
        if item.watching:
            if universe.exists(item.symbol):
                if universe.find(item.symbol)["kind"] != "etf":
                    raise Problem("请在股票筛选页收藏股票")
            else:
                prices.get(item.symbol)
        with db.txn(write=True) as c:
            watch = setting(c, "market_watch", [])
            if item.watching and item.symbol not in watch:
                watch.append(item.symbol)
            if not item.watching and item.symbol in watch:
                watch.remove(item.symbol)
            save_setting(c, "market_watch", watch)
        return output(watch)

    @app.get("/api/markets/context")
    def market_context():
        return output(book.context())

    @app.post("/api/markets/context")
    def refresh_market_context(_: Model):
        return output(book.update_context())

    @app.get("/api/markets/{symbol}")
    def market_detail(symbol: rebalance.ListedCode):
        return output(book.inspect(symbol, detail=True))

    @app.post("/api/markets/fund")
    def market_fund(item: ListedQuote):
        return output(book.refresh(item.symbol))

    @app.post("/api/markets/disclosures")
    def compare_disclosures(item: MarketBatch):
        if len(item.symbols) > 6 or len(set(item.symbols)) != len(item.symbols):
            raise Problem("请提供 1 至 6 个不同的 ETF 代码")
        return output(book.disclosures(item.symbols))

    @app.post("/api/markets/quotes")
    def market_quotes(item: MarketBatch):
        return output(book.quotes(item.symbols))

    @app.post("/api/markets/indicators")
    def market_indicators(item: MarketBatch):
        return output(book.indicators(item.symbols))

    @app.get("/api/lab")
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

    @app.post("/api/lab/history")
    def fetch_history(item: ListedQuote):
        return output(prices.refresh(agent.provider, item.symbol))

    @app.get("/api/lab/equity")
    def equity_catalog():
        return output(library.catalog())

    @app.get("/api/lab/allocation")
    def allocation_data():
        return output(allocation.desk(experiments))

    @app.get("/api/lab/allocation/templates")
    def allocation_presets():
        return output(allocation.templates())

    @app.get("/api/lab/allocation/cycles")
    def allocation_cycles():
        from .allocation.cycles.study import read

        return output({"report": read(db.folder)})

    @app.post("/api/lab/allocation/splits")
    def allocation_splits(item: equity.Composition):
        return output(allocation.split_check(item.study, library.market(item.fingerprint)))

    @app.get("/api/lab/allocation/status")
    def allocation_job():
        return output(experiments.status())

    @app.post("/api/lab/allocation")
    def allocation_grid(item: trials.AllocationRequest):
        return output(experiments.start(item), 202)

    @app.delete("/api/lab/allocation")
    def allocation_cancel():
        return output(experiments.stop(allocation=True))

    @app.post("/api/lab/allocation/replay")
    def allocation_replay(item: allocation.Comparison):
        return output(
            allocation.compare(item.study, library.market(item.fingerprint), item.control)
        )

    @app.get("/api/lab/allocation/watch")
    def observations():
        with db.txn() as c:
            return output(allocation.watches(c))

    @app.post("/api/lab/allocation/watch")
    def allocation_watch(item: allocation.Replay):
        tape = library.market(item.fingerprint)
        allocation.compact(item.study, tape)
        with db.txn(write=True) as c:
            return output(allocation.seal(c, item.study, tape), 201)

    @app.get("/api/lab/allocation/watch/{key}")
    def observation(key: equity.Fingerprint):
        with db.txn() as c:
            watch = allocation.read_watch(c, key)
        return output(allocation.observe(watch, library.market()))

    @app.delete("/api/lab/allocation/watch/{key}")
    def remove_observation(key: equity.Fingerprint):
        with db.txn(write=True) as c:
            allocation.remove(c, key)
        return output(dict(removed=True))

    @app.get("/api/lab/equity/optimization")
    def research_status():
        return output(experiments.metadata())

    @app.get("/api/lab/equity/optimization/result")
    def research_result(slot: trials.Slot):
        return output(experiments.present(slot))

    @app.post("/api/lab/equity/optimization")
    def research_start(item: trials.Request):
        return output(experiments.start(item), 202)

    @app.post("/api/lab/equity/optimization/design")
    def research_design(design: trials.Design):
        return output(experiments.preview(design))

    @app.delete("/api/lab/equity/optimization")
    def research_stop():
        return output(experiments.stop(allocation=False))

    @app.post("/api/lab/equity/optimization/reveal")
    def research_reveal(item: trials.Reveal):
        return output(trials.add_comparisons(experiments.reveal(item)))

    @app.get("/api/lab/equity/sync")
    def equity_progress():
        return output(library.status())

    @app.post("/api/lab/equity/sync")
    def equity_update():
        return output(experiments.sync(), 202)

    @app.post("/api/lab/equity/financials")
    def financial_update(all_periods: bool = False):
        return output(experiments.sync(financial=True, all_periods=all_periods), 202)

    @app.delete("/api/lab/equity/sync")
    def equity_cancel():
        return output(library.stop())

    @app.post("/api/lab/equity/replay")
    def equity_replay(item: equity.Replay):
        return output(mixed_simulation(item.study, library.market(item.fingerprint)))

    @app.post("/api/lab/equity/compose")
    def equity_compose(item: equity.Composition):
        from .equity.portfolio import compose

        return output(compose(item.study, library.market(item.fingerprint)))

    @app.post("/api/lab/equity/signal")
    def signal_snapshot(item: equity.Inspection):
        return output(equity.inspect(item, library.market(item.fingerprint)))

    @app.post("/api/lab/equity/profile")
    def factor_profile(item: equity.Profile):
        from .equity.research import profile

        return output(profile(item, library.market(item.fingerprint)))

    @app.post("/api/lab/equity/evidence")
    def factor_evidence(item: equity.Evidence):
        from .equity.research import proof

        return output(proof(item, library.market(item.fingerprint)))

    @app.post("/api/lab/equity/exposures")
    def holding_factors(item: equity.Exposure):
        from .equity.research import exposures

        return output(exposures(item, library.market(item.fingerprint)))

    @app.post("/api/lab/equity/chronology")
    def factor_history(item: equity.Evidence):
        from .equity.research import chronology

        return output(chronology(item, library.market(item.fingerprint)))

    @app.post("/api/lab/equity/diagnostics")
    def factor_diagnostics(item: equity.Replay):
        return output(diagnose(item.study, library.market(item.fingerprint)))

    @app.post("/api/lab/equity/verify")
    def equity_verify(item: Checkpoint):
        return output(partition(item.study, library.market(item.fingerprint), item.until))

    @app.get("/api/lab/equity/studies")
    def equity_studies(baskets: bool = False):
        with db.txn() as c:
            return output(mandates.saved(c, baskets))

    @app.post("/api/lab/equity/studies")
    def equity_create(item: mandates.Mandate | mandates.Basket):
        with db.txn(write=True) as c:
            return output(mandates.save(c, item), 201)

    @app.put("/api/lab/equity/studies/{key}")
    def equity_replace(
        key: studies.StudyId, item: mandates.Mandate | mandates.Basket, version: int = Query(ge=1)
    ):
        with db.txn(write=True) as c:
            return output(mandates.save(c, item, key, version))

    @app.delete("/api/lab/equity/studies/{key}")
    def equity_drop(key: studies.StudyId, version: int = Query(ge=1)):
        with db.txn(write=True) as c:
            mandates.remove(c, key, version)
        return output(dict(deleted=key))

    @app.post("/api/lab/parameters")
    def validate_parameters(item: ParameterText):
        return output(parameters.read(item.content).model_dump(mode="json"))

    @app.post("/api/lab/backtest")
    def run_simulation(item: studies.Study):
        try:
            return output(backtest.simulate(item, prices))
        except backtest.Coverage as e:
            return output({"error": str(e), "available": e.dates}, 422)

    @app.post("/api/lab/studies")
    def new_study(item: studies.Study):
        with db.txn(write=True) as c:
            return output(studies.save(c, item), 201)

    @app.put("/api/lab/studies/{key}")
    def update_study(key: studies.StudyId, item: studies.Study, version: int = Query(ge=1)):
        with db.txn(write=True) as c:
            return output(studies.save(c, item, key, version))

    @app.delete("/api/lab/studies/{key}")
    def delete_study(key: studies.StudyId, version: int = Query(ge=1)):
        with db.txn(write=True) as c:
            studies.remove(c, key, version)
        return output({"deleted": key})

    @app.post("/api/funds/search")
    def fund_search(item: FundSearch):
        return output(agent.provider.fund_search(item.query))

    @app.post("/api/funds/profile")
    def fund_profile(item: FundProfile):
        return output(
            agent.provider.fetch("profile", {"category": "etf", "symbol": item.symbol})[0]
        )

    @app.post("/api/funds/listings")
    def fund_listings(_: Model):
        return output(listings.report())

    @app.post("/api/funds/quote")
    def quote(item: ListedQuote):
        directory = agent.provider.fund_search(item.symbol)
        fund = next((r for r in directory["items"] if r["symbol"] == item.symbol), None)
        if not fund:
            raise Problem("公开 ETF 目录中未匹配到该代码，请核对品种")
        point = agent.provider.fetch("quotes", {"category": "etf", "symbol": item.symbol})[-1]
        if point["symbol"] != item.symbol:
            raise Problem("行情代码不符，请核对来源")
        return output({**point, "name": fund["name"]})

    @app.post("/api/lots")
    def trial(item: rebalance.LotTrial):
        with db.txn() as c:
            return output(rebalance.lots(strategy.strategy(c, item.strategy_id), item))

    @app.post("/api/strategies")
    @app.put("/api/strategy")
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

    @app.post("/api/statement/parse")
    def read_statement(item: statement_reader.Input):
        raw = statement_reader.recognize(item.image) if item.image else item.text
        with db.txn() as c:
            return output(
                statement_reader.parse(
                    c, item.account, raw, "vision" if item.image else "paste", item.strategy_id
                )
            )

    @app.post("/api/statement")
    def verify_account(item: strategy.Statement):
        with db.txn(write=True) as c:
            result = strategy.statement(c, item)
            if result["saved"]:
                jobs.reconcile(c)
            return output(result)

    @app.post("/api/estimate")
    def estimate(item: Quick):
        with db.txn() as c:
            return output(
                rebalance.amounts(
                    item.values, item.cash, strategy.strategy(c, item.strategy_id).targets
                )
            )

    @app.post("/api/month/review")
    def review_month(item: MonthReview):
        with db.txn(write=True) as c:
            result = rebalance.close_month(
                c, item.revision, item.note, remember=item.remember, strategy_id=item.strategy_id
            )
            jobs.reconcile(c)
            return output(result)

    @app.put("/api/policy")
    def policy(item: Policy):
        with db.txn(write=True) as c:
            save_setting(c, "policy", item.model_dump())
            audit(c, "policy.update", item.model_dump())
            jobs.reconcile(c)
        return output({"saved": True})

    @app.post("/api/accounts")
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

    @app.put("/api/accounts/{key}")
    def rename_account(key: int, item: Rename):
        with db.txn(write=True) as c:
            if not c.execute("UPDATE accounts SET name=? WHERE id=?", (item.name, key)).rowcount:
                raise Problem("账户不存在")
            audit(c, "account.rename", {"id": key})
        return output({"id": key})

    @app.post("/api/assets")
    def new_asset(item: Instrument):
        with db.txn(write=True) as c:
            ledger.instrument(c, item)
        return output({"symbol": item.symbol}, 201)

    @app.put("/api/assets/{symbol}")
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

    @app.put("/api/assets/{symbol}/watch")
    def watch_asset(symbol: Symbol, item: Watch):
        with db.txn(write=True) as c:
            if not c.execute(
                "UPDATE instruments SET watching=? WHERE symbol=?", (int(item.watching), symbol)
            ).rowcount:
                raise Problem("标的不存在")
            audit(c, "instrument.watch", {"symbol": symbol, "watching": item.watching})
        return output({"symbol": symbol})

    @app.get("/api/entries")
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

    @app.post("/api/entries")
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

    @app.post("/api/entries/{key}/void")
    def void(key: int, item: Correction):
        with db.txn(write=True) as c:
            ledger.void_entry(c, key, item.reason)
            jobs.reconcile(c)
        return output({"id": key})

    @app.get("/api/prices/{symbol}")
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

    @app.post("/api/prices")
    def add_price(item: Price):
        with db.txn(write=True) as c:
            changed = ledger.mark(c, item)
            jobs.reconcile(c)
        return output({"added": changed})

    @app.post("/api/prices/{key}/void")
    def void_price(key: int):
        with db.txn(write=True) as c:
            ledger.void_mark(c, key)
            jobs.reconcile(c)
        return output({"id": key})

    @app.post("/api/import")
    def load_csv(item: Import):
        result = import_csv(db, item.text, prices=item.prices, confirm=item.confirm)
        if result["committed"]:
            with db.txn(write=True) as c:
                jobs.reconcile(c)
        return output(result)

    @app.get("/api/export")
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

    @app.get("/api/backup")
    def backup():
        from .db import now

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

    @app.get("/api/log")
    def events():
        with db.txn() as c:
            return output(rows(c, "SELECT * FROM log ORDER BY id DESC LIMIT 150"))

    @app.post("/api/notes")
    def note(item: memory.Note):
        with db.txn(write=True) as c:
            key = memory.create_note(c, item)
            jobs.reconcile(c)
        return output({"id": key}, 201)

    @app.post("/api/notes/{key}/review")
    def review(key: int, item: Outcome):
        with db.txn(write=True) as c:
            memory.conclude(c, key, item.outcome)
            jobs.reconcile(c)
        return output({"id": key})

    @app.post("/api/notes/{key}/archive")
    def archive(key: int):
        with db.txn(write=True) as c:
            memory.forget(c, key)
            jobs.reconcile(c)
        return output({"id": key})

    @app.post("/api/runs")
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

    @app.get("/api/runs")
    def past_runs(offset: int = Query(0, ge=0)):
        with db.txn() as c:
            return output(list_runs(c, 60, offset))

    @app.get("/api/runs/{key}")
    def run(key: str):
        with db.txn() as c:
            return output(jobs.read_run(c, key))

    @app.post("/api/runs/{key}/cancel")
    def stop(key: str):
        with db.txn(write=True) as c:
            jobs.cancel(c, key)
        return output({"id": key})

    @app.post("/api/tasks")
    def schedule(item: jobs.Task):
        if item.request.mode == "etf":
            for symbol in item.request.symbols:
                prices.get(symbol)
        with db.txn(write=True) as c:
            key = jobs.schedule_task(c, item)
            jobs.reconcile(c)
        return output({"id": key}, 201)

    @app.post("/api/tasks/{key}/{action}")
    def change(key: int, action: Literal["pause", "resume", "archive", "run"]):
        with db.txn(write=True) as c:
            run_id = jobs.change_task(c, key, action)
            jobs.reconcile(c)
        agent.wakeup.set()
        return output({"id": run_id})

    @app.post("/api/alerts/{key}/seen")
    def seen(key: int):
        from .db import now

        with db.txn(write=True) as c:
            c.execute("UPDATE alerts SET seen=? WHERE id=? AND seen IS NULL", (now(), key))
        return output({"id": key})

    @app.get("/")
    def frontend():
        if not (web / "index.html").is_file():
            return problem("请从启动器构建前端", 503)
        return FileResponse(web / "index.html")

    if (web / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=web / "assets"), name="assets")
    return app
