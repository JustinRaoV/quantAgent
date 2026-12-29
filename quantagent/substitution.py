"""Side-by-side trials of one portfolio slot using an isolated set of public price tapes."""

from __future__ import annotations

from decimal import Decimal as D
from typing import Annotated, Literal

from pydantic import Field

from . import backtest, screen_series
from .db import Problem
from .rebalance import ListedCode
from .studies import Allocation, Part, Study
from .types import Amount, Cash, Model, Pct


class Substitution(Model):
    candidates: list[ListedCode] = Field(min_length=2, max_length=6)
    fixed: list[ListedCode] = Field(default_factory=list, max_length=11)
    capital: Annotated[Amount, Field(le=D("10000000000"))]
    years: Literal[1, 3, 5] = 3
    fee_bps: Pct = D(2)
    min_fee: Annotated[Cash, Field(le=D(1000))] = D(5)
    slippage_bps: Pct = D(2)


def compare(request: Substitution, universe):
    symbols = request.candidates + request.fixed
    if len(set(symbols)) != len(symbols):
        raise Problem("候选与固定仓位的代码不能重复")
    pool = universe.tapes(symbols)
    peers = {pool[s][0].get("peer") for s in request.candidates}
    if len(peers) != 1 or None in peers or "" in peers:
        raise Problem("换标回测需要相同跟踪基准和管理方式")
    if any(pool[s][0].get("peer") in peers for s in request.fixed):
        raise Problem("固定仓位不能包含候选组内的 ETF")
    history = {}
    days = []
    for symbol in symbols:
        info, chart = pool[symbol]
        if not chart:
            raise Problem(f"{symbol} 缺少历史行情")
        try:
            series = screen_series.to_series(chart, info)
        except ValueError as exc:
            raise Problem(f"{symbol} 需在筛选页核对日线与权益后再比较") from exc
        history[symbol] = (series, series.metadata())
        days.append({b.day for b in series.bars[1:]})
    common = set.intersection(*days)
    if len(common) < 2:
        raise Problem("候选与固定仓位没有共同交易区间")
    end = max(common)
    try:
        lower = end.replace(year=end.year - request.years)
    except ValueError:
        lower = end.replace(year=end.year - request.years, day=28)
    sample = [d for d in common if d >= lower]
    if len(sample) < 2:
        raise Problem("所选区间没有足够的共同交易日")
    start = min(sample)
    count = len(request.fixed) + 1
    each, remainder = divmod(10000, count)
    weights = [D(each + (i < remainder)) / 100 for i in range(count)]
    variants = []
    for symbol in request.candidates:
        targets = [
            Allocation(symbol=key, weight=w)
            for key, w in zip([symbol, *request.fixed], weights, strict=True)
        ]
        mode = "rebalance" if request.fixed else "hold"
        config = Study(
            name=f"换标试算 {symbol}",
            start=start,
            end=end,
            capital=request.capital,
            benchmark=None,
            fee_bps=request.fee_bps,
            min_fee=request.min_fee,
            slippage_bps=request.slippage_bps,
            parts=[
                Part(
                    name="月度等权" if request.fixed else "单只持有",
                    weight=100,
                    mode=mode,
                    frequency="monthly",
                    targets=targets,
                )
            ],
        )
        result = backtest.simulate(config, history)
        if any(r["reason"] == "超过买入限价" for r in result["unfilled"] if r["day"] == start):
            raise Problem(f"{symbol} 所在组合开盘超出买入限价，无法在同日起点公平对比")
        if any(not r["quantity"] for r in result["opening"]["positions"]):
            raise Problem("初始资金不足以为全部仓位各买入一手，请调整预算或固定仓位。")
        variants.append(
            dict(
                symbol=symbol,
                stats=result["stats"],
                sessions=result["sessions"],
                missing=sum(r["missing"] for r in result["sources"]),
                trades=len(result["trades"]),
                study=config.model_dump(),
                fingerprints={r["symbol"]: r["fingerprint"] for r in result["sources"]},
            )
        )
    return dict(
        start=start,
        end=end,
        sample=len(sample),
        weight=weights[0],
        capital=request.capital,
        variants=variants,
        shortened=start > lower and (start - lower).days > 12,
    )
