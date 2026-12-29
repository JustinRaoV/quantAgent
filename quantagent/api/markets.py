"""Markets endpoints."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter

from .. import listings, rebalance, strategy, substitution
from ..db import Problem, save_setting, setting
from ..types import Model, Symbol
from .responses import output
from .schema import (
    FundProfile,
    FundSearch,
    ListedQuote,
    MarketBatch,
    MarketWatch,
    ScreenUpdate,
    StockWatch,
)
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api")
    db = services.db
    agent = services.worker
    book = services.worker.market
    prices = services.worker.market.prices
    universe = services.universe
    sync = services.sync

    @router.get("/screen")
    def screen_status():
        return output({"meta": universe.state(), "job": sync.status()})

    @router.get("/screen/list/{kind}")
    def screen_board(kind: Literal["stock", "etf"]):
        result = universe.board(kind)
        with db.txn() as c:
            result["watch"] = setting(c, "market_watch" if kind == "etf" else "stock_watch", [])
        return output(result)

    @router.get("/screen/chart/{symbol}")
    def screen_chart(symbol: Symbol):
        return output(universe.details(symbol))

    @router.post("/screen/sync")
    def screen_sync(body: ScreenUpdate):
        if body.mode in ("financials", "quarters") and body.kind != "stock":
            raise Problem("股票财报需在股票筛选页更新")
        if body.mode in ("profiles", "valuation") and body.kind != "etf":
            raise Problem("仅 ETF 提供基金资料和指数估值")
        if body.symbols and (
            body.mode not in ("history", "profiles", "valuation")
            or len(set(body.symbols)) != len(body.symbols)
        ):
            raise Problem("仅历史、基金资料与指数估值可指定标的，且代码不能重复")
        return output(sync.start(body.mode, body.kind, body.symbols))

    @router.post("/screen/stop")
    def screen_stop(_: Model):
        return output(sync.stop())

    @router.post("/screen/substitute")
    def screen_substitute(body: substitution.Substitution):
        return output(substitution.compare(body, universe))

    @router.post("/screen/prepare")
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

    @router.post("/screen/watch")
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

    @router.get("/markets")
    def market_board():
        with db.txn() as c:
            watch = setting(c, "market_watch", [])
        return output({**book.board(), "watch": watch})

    @router.post("/markets/watch")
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

    @router.get("/markets/context")
    def market_context():
        return output(book.context())

    @router.post("/markets/context")
    def refresh_market_context(_: Model):
        return output(book.update_context())

    @router.get("/markets/plan")
    def plan_markets(strategy_id: strategy.StrategyId = "main"):
        with db.txn() as c:
            plan = strategy.strategy(c, strategy_id)
        return output(book.review_funds([r.symbol for r in plan.routes], universe))

    @router.get("/markets/{symbol}")
    def market_detail(symbol: rebalance.ListedCode):
        return output(book.inspect(symbol, detail=True))

    @router.post("/markets/fund")
    def market_fund(item: ListedQuote):
        return output(book.refresh(item.symbol))

    @router.post("/markets/disclosures")
    def compare_disclosures(item: MarketBatch):
        if len(item.symbols) > 6 or len(set(item.symbols)) != len(item.symbols):
            raise Problem("请提供 1 至 6 个不同的 ETF 代码")
        return output(book.disclosures(item.symbols))

    @router.post("/markets/quotes")
    def market_quotes(item: MarketBatch):
        return output(book.quotes(item.symbols))

    @router.post("/markets/indicators")
    def market_indicators(item: MarketBatch):
        return output(book.indicators(item.symbols))

    @router.post("/funds/search")
    def fund_search(item: FundSearch):
        return output(agent.provider.fund_search(item.query))

    @router.post("/funds/profile")
    def fund_profile(item: FundProfile):
        return output(
            agent.provider.fetch("profile", {"category": "etf", "symbol": item.symbol})[0]
        )

    @router.post("/funds/listings")
    def fund_listings(_: Model):
        return output(listings.report())

    @router.post("/funds/quote")
    def quote(item: ListedQuote):
        directory = agent.provider.fund_search(item.symbol)
        fund = next((r for r in directory["items"] if r["symbol"] == item.symbol), None)
        if not fund:
            raise Problem("公开 ETF 目录中未匹配到该代码，请核对品种")
        point = agent.provider.fetch("quotes", {"category": "etf", "symbol": item.symbol})[-1]
        if point["symbol"] != item.symbol:
            raise Problem("行情代码不符，请核对来源")
        return output({**point, "name": fund["name"]})

    return router
