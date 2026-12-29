"""A separate, trade-free mark of the original ETF holdings. Never a continuation backtest."""

from __future__ import annotations

import hashlib
from datetime import date
from decimal import Decimal as D

from ..db import Problem, dump
from ..equity.archive import TRADED
from ..equity.broker import price
from ..equity.simulation import simulate
from ..ledger import money
from ..screen_series import to_series
from ..universe import Universe
from .design import CATALOG, PROTOCOL, SYMBOLS, mandate

AS_OF = date(2026, 12, 25)
CUTOFF = date.fromisoformat(PROTOCOL["windows"]["full"][1])
# Per unit. The exchange notices quote 11.084 and 20.381 CNY per ten units.
# SSE notices 511010_20261217_YRGD and 511260_20261217_CGU0, both ex on Dec 22.
CHECK_DIVIDENDS = {"511010.SH": D("1.1084"), "511260.SH": D("2.0381")}


def snapshot(library, report):
    """Cross-check the splice date and all overlapping raw prices. No imputed opening limits."""
    tape = library.market(report["fingerprint"])
    u = Universe(library.folder)
    observations = {}
    sessions = None
    matches = 0
    for symbol in SYMBOLS.values():
        info = u.details(symbol)
        series = to_series(info["chart"], info["item"])
        j = tape.lookup(symbol)
        dividends, splits = series.events()
        daily = {}
        for b in series.bars:
            if b.day <= CUTOFF:
                i = tape.before_or_on(b.day)
                if (
                    i < 0
                    or b.day != tape.dates[i]
                    or b.close != price(tape.close[i, j])
                    or (tape.flags[i, j] & TRADED and b.open != price(tape.opening[i, j]))
                ):
                    raise Problem(f"{symbol} 两个本地行情源未对齐")
                matches += 1
            if CUTOFF <= b.day <= AS_OF:
                if b.day > CUTOFF and b.day in splits:
                    raise Problem("观察区间有份额变更，不发布持仓静态估值")
                daily[b.day] = (b.close, dividends[b.day].cash if b.day in dividends else D(0))
        if CUTOFF not in daily or AS_OF not in daily or (sessions and list(daily) != sessions):
            raise Problem("观察月份的共同行情不足")
        if symbol in CHECK_DIVIDENDS:
            if daily.get(date(2026, 12, 22), (0, 0))[1] != CHECK_DIVIDENDS[symbol]:
                raise Problem("12 月国债 ETF 分红与交易所公告不一致")
        sessions = list(daily)
        observations[symbol] = daily
    marks = {}
    for k, item in CATALOG.items():
        if "parts" in item or "stock" in item["mix"]:
            continue
        run = simulate(mandate(item, *PROTOCOL["windows"]["full"]), tape)
        expected = report["paths"][k]["full"][-1]
        positions = {x["symbol"]: x["shares"] for x in run["positions"] if x["shares"]}
        cash = run["stats"]["cash"] + run["stats"]["pending"]
        values = []
        for d in sessions:
            capital = cash
            for code, size in positions.items():
                close, dividend = observations[code][d]
                if d > CUTOFF:
                    due = money(size * dividend)
                    cash += due
                    capital += due
                capital += money(close * size)
            values.append(int(capital * 100))
        if values[0] != expected:
            raise Problem(f"{k} 月末净值与观察起点不一致")
        marks[k] = dict(return_pct=round(100 * (values[-1] / values[0] - 1), 6), cents=values)
    source = {
        k: [[day, *values] for day, values in bars.items()] for k, bars in observations.items()
    }
    return dict(
        calendar=sessions,
        matched=matches,
        marks=marks,
        checksum=hashlib.sha256(dump(source).encode()).hexdigest(),
        dividends=[
            dict(symbol=k, day=d, cash=c)
            for k, v in observations.items()
            for d, (_, c) in v.items()
            if c and d > CUTOFF
        ],
    )


def attach(library, report):
    """Supplement an existing backtest. Missing quotes must never change the main experiment."""
    try:
        report["observation"] = snapshot(library, report)
    except (Problem, ValueError, OSError, KeyError):
        report["observation"] = None
        report["observation_note"] = (
            "补充行情缺失或核对未通过，未提供 12 月期末持仓静态估值。主实验截止日不变。"
        )
