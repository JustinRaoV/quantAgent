"""Daily exposure and additive P&L attribution, including all fees, pending payments and idle cash."""

from __future__ import annotations

from collections import Counter, defaultdict
from decimal import Decimal as D

import numpy as np

from ..db import Problem
from ..equity.portfolio import compose
from ..equity.simulation import simulate
from ..equity.spec import Basket


def rounded(x, digits=6):
    return round(float(x), digits)


def ratio(values, denominator):
    return np.divide(
        values, denominator, out=np.zeros_like(values, dtype=float), where=denominator > 0
    )


class Attribution:
    """Aggregate by ETF and one stock bucket. Observe each broker only after the close."""

    def __init__(self, tape, study):
        self.capital = float(study.capital)
        self.start, end = tape.interval(study)
        self.size = end - self.start + 1
        self.market = defaultdict(lambda: np.zeros(self.size))
        self.pnl = defaultdict(lambda: np.zeros(self.size))
        self.reasons = Counter()
        self.cycles = []
        self.stocks = np.zeros(self.size)

    def close(self, book, i, nav):
        t = i - self.start
        # Cash flows of past stock holdings are accounted for by the stock residual, so
        # observation stays O(open positions + distinct ETFs), even after thousands of trades.
        etfs = {j: val for j, val in book.flow.items() if j >= book.tape.stock_count}
        stock_pnl = nav - book.spec.capital
        self.market["cash"][t] += float(book.cash + book.pending())
        self.stocks[t] += sum(
            j < book.tape.stock_count for j in book.lots.keys() | book.frozen.keys()
        )
        for j in book.lots.keys() | book.frozen.keys() | etfs.keys():
            value = book.value(j, i)
            if j < book.tape.stock_count:
                self.market["stock"][t] += float(value)
                continue
            key = book.tape.assets[j]["symbol"]
            self.market[key][t] += float(value)
            gain = value + etfs.get(j, D(0))
            self.pnl[key][t] += float(gain)
            stock_pnl -= gain
        if stock_pnl:
            self.pnl["stock"][t] += float(stock_pnl)

    def collect(self, label, run):
        self.reasons.update(o["reason"] for o in run["orders"] if o["reason"])
        self.cycles.append((label, run["cycles"]))

    def summarize(self, run, study, *, history=False):
        prices = np.array([float(bar["value"]) for bar in run["curve"]])
        books = study.investments() if isinstance(study, Basket) else [study]
        planned = defaultdict(lambda: np.zeros(self.size))
        dates = {row["day"]: i for i, row in enumerate(run["curve"])}
        for s, (_, cycles) in zip(books, self.cycles, strict=True):
            for k, c in enumerate(cycles):
                a = dates[c["first"]]
                b = dates[cycles[k + 1]["first"]] if k + 1 < len(cycles) else self.size
                cash = float(s.reserve_pct) + c.get("policy", {}).get("cash", 0)
                weights = {"cash": cash, "stock": float(s.ranked_pct)}
                if s.rule:
                    weights.update({x["symbol"]: x["weight"] for x in c["policy"]["assets"]})
                else:
                    for anchor in s.fixed:
                        if anchor.symbol.startswith(("5", "15")):
                            weights[anchor.symbol] = float(anchor.weight)
                        else:
                            weights["stock"] += float(anchor.weight)
                for key, w in weights.items():
                    if w or key not in ("cash", "stock"):
                        planned[key][a:b] += w * float(s.capital) / self.capital
        if not np.allclose(sum(planned.values()), 100, rtol=0, atol=0.0001):
            raise Problem("逐日配置预算未对平")
        if not np.allclose(sum(self.market.values()), prices, atol=0.001, rtol=0):
            raise Problem("逐日收盘持仓与现金未对平")
        if not np.allclose(sum(self.pnl.values()), prices - self.capital, atol=0.001, rtol=0):
            raise Problem("逐日盈亏贡献未对平")
        prev = np.r_[self.capital, prices[:-1]]
        ret = ratio(prices - prev, prev)
        centered = ret - ret.mean()
        variance = float(centered @ centered)
        trough_day = run["stats"]["trough_day"]
        trough = dates[trough_day] if trough_day is not None else None
        peak = (
            int(np.argmax(np.r_[self.capital, prices[: trough + 1]])) - 1
            if trough is not None
            else -1
        )
        high = prices[peak] if peak >= 0 else self.capital
        decline = (prices[trough] - high) if trough is not None else 0
        rows = []
        history_rows = {}
        # Trading-date means, not just the first order or the last holdings.
        for key in sorted(self.market.keys() | self.pnl.keys() | planned.keys()):
            amounts = self.market[key]
            gain = self.pnl[key]
            daily = ratio(np.diff(gain, prepend=0), prev)
            w = ratio(amounts, prices) * 100
            targets = planned[key]
            exposure = rounded(100 * (centered @ daily) / variance, 5) if variance > 1e-16 else None
            rows.append(
                dict(
                    symbol=key,
                    target=rounded(targets.mean()),
                    mean=rounded(w.mean()),
                    low=rounded(w.min()),
                    high=rounded(w.max()),
                    end=rounded(w[-1]),
                    value=rounded(amounts[-1], 2),
                    risk=exposure,
                    pnl=rounded(gain[-1], 2),
                    peak_to_trough=rounded(gain[trough] - (gain[peak] if peak >= 0 else 0), 2)
                    if trough is not None
                    else 0,
                    contribution=rounded(100 * gain[-1] / self.capital),
                    days_absent=int(np.sum((targets > 0) & (amounts == 0))),
                    absent_pct=rounded(100 * np.mean((targets > 0) & (amounts == 0))),
                    target_days=int(np.sum(targets > 0)),
                )
            )
            if history:
                history_rows[key] = dict(
                    weight=np.round(w, 4).tolist(), target=np.round(targets, 4).tolist()
                )
        if abs(sum(a["peak_to_trough"] for a in rows) - decline) > 0.001:
            raise Problem("最大回撤期间的各项盈亏未对平")
        return dict(
            high_water=rounded(high, 2) if trough is not None else None,
            decline=rounded(decline, 2),
            rows=sorted(rows, key=lambda x: -x["mean"]),
            blocked_by=dict(self.reasons),
            names_held=rounded(np.mean(self.stocks), 2),
            **({"history": history_rows} if history else {}),
        )


def run_book(study, tape, *, detail=False, history=False, yearly=None):
    attribution = Attribution(tape, study) if detail else None
    close = attribution.close if attribution else None
    if isinstance(study, Basket):
        if yearly:
            raise Problem("组合不支持逐年更换因子")
        result = compose(
            study, tape, observe=attribution.collect if detail else None, observe_close=close
        )
    else:
        result = simulate(study, tape, yearly=yearly, observe_close=close)
        if detail:
            attribution.collect(study.name, result)
    if detail:
        result["attribution"] = attribution.summarize(result, study, history=history)
    return result
