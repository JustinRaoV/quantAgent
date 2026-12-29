"""Sparse, version-aware joins. Both lookup keys are known before a cross-section is scored."""

from __future__ import annotations

from datetime import date, timedelta
from functools import lru_cache

import numpy as np

from ..db import Problem
from .archive import TRADED
from .vintages import CAPITAL, CLOSE, ENDS, empty

DATE_BASE = 100_000_000
QUARTER_BASE = 10_000


def stamp(d):
    return d.year * 10000 + d.month * 100 + d.day


@lru_cache(maxsize=8192)
def iso(n):
    if not n:
        return None
    return date.fromisoformat(str(int(n))).isoformat()


def quarter_id(period):
    return (period.astype(np.int64) // 10000 - 1900) * 4 + np.searchsorted(ENDS, period % 10000)


def quarter_end(q):
    return (q // 4 + 1900) * 10000 + np.take(ENDS, q % 4)


def _indices(rows, tape):
    codes, back = np.unique(rows["code"], return_inverse=True)
    # Both archives report the whole history using a stable company key.
    # F10 additionally mirrors it under expired tickers even years after a rename.
    # The visible historical ticker is always resolved separately by Market.code().
    index = tape.index
    return np.array([index.get(c.decode(), -1) for c in codes], dtype=np.int64)[back]


class _Stream:
    """Most recent period, then most recent version. A late correction cannot
    displace a more recent fiscal period, but still affects its comparatives."""

    def __init__(self, rows, tape, *, is_capital=False):
        idx = _indices(rows, tape)
        take = np.flatnonzero((idx >= 0) & (idx < tape.stock_count))
        if is_capital:
            # A public closing market cap is observable at that close. An announced
            # capital change requires a prior notice AND arrival of the effective date.
            known = np.maximum(rows["end"], rows["notice"] + 1)
            period = rows["end"]
            blank = np.zeros(1, dtype=CAPITAL)
            blank["shares"] = np.nan
        else:
            # Day-only publications are not assumed known by the same day's close.
            if (
                np.any(rows["known"] < rows["published"])
                or np.any(rows["published"] <= rows["period"])
                or np.any(rows["begin_known"] > rows["known"])
                or np.any(rows["share_day"] > rows["period"])
            ):
                raise Problem("历史财报的公告日或版本日期不可信")
            known = rows["known"] + 1
            period = rows["period"]
            blank = empty(1)
        order = take[np.lexsort((known[take], period[take], idx[take]))]
        self.rows = np.concatenate((blank, rows[order]))
        self.stock = np.r_[-1, idx[order]]
        keys = idx[order] * DATE_BASE + known[order]
        sequence = np.argsort(keys, kind="stable")
        self.days = keys[sequence]
        self.latest = np.r_[0, np.maximum.accumulate(sequence + 1)]
        if not is_capital:
            self.quarters = quarter_id(self.rows["period"])
            self.keys = (self.stock[1:] * QUARTER_BASE + self.quarters[1:]) * DATE_BASE + self.rows[
                "known"
            ][1:]
            if not np.all(np.diff(self.keys) > 0):
                raise Problem("同股同季同日存在重复财报版本")

    def at(self, picks, day):
        found = self.latest[np.searchsorted(self.days, picks * DATE_BASE + day, side="right")]
        return np.where(self.stock[found] == picks, found, 0)

    def at_period(self, picks, quarters, day):
        key = (picks * QUARTER_BASE + quarters) * DATE_BASE + day
        found = np.searchsorted(self.keys, key, side="left")
        return np.where((self.stock[found] == picks) & (self.quarters[found] == quarters), found, 0)

    def versions(self, stock, q, day):
        low = (stock * QUARTER_BASE + q) * DATE_BASE
        start, stop = np.searchsorted(self.keys, [low, low + day])
        return self.rows[start + 1 : stop + 1]


class History:
    def __init__(self, tape, records, capital, summary):
        self.filings = _Stream(records, tape)
        self.capital = _Stream(capital, tape, is_capital=True)
        self.summary = summary
        # Cross-check observable share changes at ex-dates. Some filings reflect
        # the new shares at the record-date close immediately before the ex-date.
        # A stock still reporting the pre-event count cannot be valued reliably.
        events = sorted(
            (j * DATE_BASE + stamp(tape.dates[i]), stamp(tape.dates[max(0, i - 1)]))
            for i, items in tape.actions.items()
            for j, a in items.items()
            if j < tape.stock_count and "split" in a and float(a["split"]) != 1
        )
        self.split_days = np.array([-1] + [day for day, _ in events], dtype=np.int64)
        self.split_basis = np.array([0] + [basis for _, basis in events], dtype=np.int64)

    def capital_gap(self, picks, day, capital):
        index = np.searchsorted(self.split_days, picks * DATE_BASE + day, side="right") - 1
        event = self.split_days[index]
        mask = (event // DATE_BASE == picks) & (capital["end"] < self.split_basis[index])
        return np.where(mask, event % DATE_BASE, 0)

    def prefix(self, tape):
        """Re-index from only the records visible at the verification cutoff."""
        end = stamp(tape.dates[-1])
        r = self.filings.rows[1:]
        c = self.capital.rows[1:]
        return History(
            tape,
            r[r["known"] < end],
            c[(c["end"] <= end) & ((c["source"] == CLOSE) | (c["notice"] < end))],
            dict(self.summary, through=tape.meta["dates"][-1]),
        )

    def snapshot(self, tape, i, picks, max_age=240, trace=False, require_calendar=False):
        if tape.meta["dates"][i] > self.summary["through"]:
            raise Problem("所选信号日超出财报库覆盖，请先更新历史财报")
        return View(
            self, tape, i, np.asarray(picks, dtype=np.int64), max_age, trace, require_calendar
        )


class View:
    def __init__(self, book, tape, i, picks, max_age, trace, require_calendar):
        self.history = book
        self.picks = picks
        self.when = tape.dates[i]
        self.day = stamp(self.when)
        self.f = book.filings
        self.trace = {} if trace else None
        self.require_calendar = require_calendar
        self.components = {} if trace else None
        self.price = tape.close[i, picks].astype(float) / 10000
        self.current = self.f.at(picks, self.day)
        self.q = self.f.quarters[self.current]
        self.absent = self.current == 0
        self.old = (~self.absent) & (
            self.f.rows["period"][self.current] < stamp(self.when - timedelta(days=max_age))
        )
        self.fresh = ~(self.absent | self.old)
        self.cap_index = book.capital.at(picks, self.day)
        self.capital = book.capital.rows[self.cap_index]
        self.gap = book.capital_gap(picks, self.day, self.capital)
        self.market_value = self.capital["shares"] * self.price
        self.market_value[
            (tape.numbers[picks] == 689009)
            | ((tape.flags[i, picks] & TRADED) == 0)
            | (self.gap > 0)
        ] = np.nan
        self.memo = {0: self.current}
        self.cache = {}

    def index(self, offset):
        """'fy' is the last calendar year-end, for the TTM bridge."""
        if offset not in self.memo:
            if isinstance(offset, str):
                q = self.q // 4 * 4 - 1 - int(offset[2:])
            else:
                q = self.q - offset
            self.memo[offset] = self.f.at_period(self.picks, q, self.day)
        return self.memo[offset]

    def value(self, key, offset=0):
        index = self.index(offset)
        if self.trace is not None:
            k = int(index[0])
            q = self.q[0]
            if self.current[0]:
                required = (
                    q - offset if isinstance(offset, int) else q // 4 * 4 - 1 - int(offset[2:])
                )
                self.trace.setdefault((int(required), k), set()).add(key)
        values = self.f.rows[key][index]
        if self.require_calendar:
            return np.where(self.f.rows["matched"][index], values, np.nan)
        return values

    def total(self, key, lag=0):
        """Annual figure or YTD + previous calendar FY - prior-year matching YTD."""
        name = ("ttm", key, lag)
        if name not in self.cache:
            y = self.value(key, lag)
            annual = (self.q % 4) == 3
            if not np.all(annual):
                y = np.where(annual, y, y + self.value(key, f"fy{lag}") - self.value(key, lag + 4))
            self.cache[name] = y
        return self.cache[name]

    def single(self, key, lag=0):
        name = ("quarter", key, lag)
        if name not in self.cache:
            y = self.value(key, lag)
            first = ((self.q - lag) % 4) == 0
            if not np.all(first):
                y = np.where(first, y, y - self.value(key, lag + 1))
            self.cache[name] = y
        return self.cache[name]
