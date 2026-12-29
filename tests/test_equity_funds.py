"""ETF retirement cannot be treated as a stock loss, a sale or an ordinary dividend."""

from collections import Counter
from datetime import date
from decimal import Decimal as D

import numpy as np
import pytest

from quantagent.db import Problem
from quantagent.equity.archive import LISTED, NO_PRINT, TRADED, matrices
from quantagent.equity.builder import FIELDS, close_fund, fund_marks, historical_etfs
from quantagent.equity.etf_notices import DISTRIBUTIONS, TERMINATED
from quantagent.equity.simulation import simulate
from quantagent.equity.verification import partition
from tests.equity_seed import CODES, ETF, sample
from tests.test_equity import START, mandate, retire


def test_fund_lifetimes_and_payments_are_dated_deduplicated_and_known():
    rows = historical_etfs([], "2026-11-30")
    assert len(rows) == len(TERMINATED)
    assert next(a for a in rows if a["symbol"] == "159895.SZ")["exit"] == "2026-12-22"
    assert not any(a["symbol"].startswith(("511760", "511680", "511890")) for a in rows)
    assert not any(row["listed"] > "2019-01-03" for row in historical_etfs([], "2019-01-03"))
    assert len(DISTRIBUTIONS) == len({(code, pay) for code, _, pay, *_ in DISTRIBUTIONS})
    for code, notice, pay, amount, source in DISTRIBUTIONS:
        _, listed, exit_day, _ = TERMINATED[code]
        assert listed < notice <= pay < exit_day
        assert D(amount) > 0 and date.fromisoformat(source[2:10]) <= date.fromisoformat(notice)
    assert len([r for r in DISTRIBUTIONS if r[0] == "516680"]) == 1
    assert len([r for r in DISTRIBUTIONS if r[0] == "511230"]) == 3


def test_cancel_units_once_and_credit_only_each_publicly_dated_payment():
    m = sample()
    i = m.dates.index(START)
    spec = mandate(anchors=[(ETF, 100)], frequency="once", buy_gap_pct=0)
    retire(m, ETF, i + 12)
    m.flags[i + 2 : i + 12, ETF] = LISTED | NO_PRINT
    for n, (t, v) in enumerate([(i + 4, "9.37"), (i + 8, "0.029")], 1):
        m.actions[t][ETF] = dict(
            liquidation=v,
            installment=n,
            pay=str(m.dates[t]),
            source="public-test-notice",
            announcement=str(m.dates[t - 1]),
        )
    result = simulate(spec, m)
    assert len(result["orders"]) == 1
    assert result["stats"]["liquidations"] == 2
    assert result["stats"]["distributions"] == result["stats"]["delistings"] == 0
    assert [row["cash"] for row in result["curve"][:10]] == [0] * 4 + [93700] * 4 + [93990] * 2
    assert [row["etf"] for row in result["curve"][:8]] == [100000] * 4 + [0] * 4
    assert [e["shares"] for e in result["events"]] == [10000, 10000]
    assert result["positions"][0]["pnl"] == -6010
    proof = partition(spec, m, m.dates[i + 5], result)
    assert proof["ok"] and proof["early"]["stats"]["ending"] == 93700
    assert proof["early"]["stats"]["liquidations"] == 1
    with pytest.raises(Problem, match="基准"):
        simulate(spec.model_copy(update={"end": m.dates[i + 6], "benchmark": CODES[ETF]}), m)


def test_unsupported_cash_distribution_fails_only_on_exit_if_actually_held():
    m = sample()
    i = m.dates.index(START)
    retire(m, ETF, i + 9)
    s = mandate(anchors=[(ETF, 100)], frequency="once")
    assert simulate(s.model_copy(update={"end": m.dates[i + 8]}), m)["stats"]["trade_count"] == 1
    with pytest.raises(Problem, match="清算款"):
        simulate(s, m)
    m.flags[i, ETF] = LISTED | NO_PRINT
    assert not simulate(s, m)["events"]


def test_retired_fund_quote_coverage_does_not_add_liquidation_as_a_dividend():
    dates = np.array([20171018, 20171106, 20180109, 20180117, 20180123, 20180125])
    rows = np.zeros(2, dtype=[(field, "i8" if field == "datetime" else "f8") for field in FIELDS])
    rows["datetime"] = dates[:2] * 1000000
    rows["close"] = 109.522
    rows["volume"][0] = 120000
    panel = matrices(None, (len(dates), 1))
    actions = []
    asset = dict(symbol="511210.SH", exit="2018-01-26")
    clip = close_fund(rows, dates, 0, len(dates), asset, 0, panel, actions, Counter())
    assert len(clip) == 1 and asset["payments"] == 1
    (event,) = actions
    assert event["i"] == 4 and D(event["liquidation"]) == D("112.79")
    assert "cash" not in event and not np.any(panel["flags"][1:, 0] & TRADED)
    assert not np.any(panel["opening"][1:, 0])
    assert np.all(panel["close"][1:, 0] == 1095220)
    rows["close"][1] += 1
    with pytest.raises(Problem, match="停牌"):
        close_fund(rows, dates, 0, len(dates), asset, 0, panel, [], Counter())


def test_frozen_fund_units_stay_in_etf_value_until_delivery():
    m = sample()
    i = m.dates.index(START)
    retire(m, ETF, i + 2)
    m.assets[ETF]["conversion"] = dict(
        successor=CODES[ETF + 1],
        available=str(m.dates[i + 5]),
        units="1",
        received="0.85",
        source="test",
        listing="test",
    )
    spec = mandate(anchors=[(ETF, 100)], frequency="once", buy_gap_pct=0)
    result = simulate(spec, m)
    assert result["curve"][3]["stock"] == 0
    assert result["curve"][3]["frozen"] == result["curve"][3]["etf"] == 100000
    assert result["curve"][5]["etf"] == 85000
    assert result["stats"]["exchanges"] == 1 and not result["stats"]["liquidations"]
    frozen, delivered = result["events"]
    assert "received" not in frozen and "units" not in frozen
    assert delivered["received"] == "0.85" and delivered["after"] == 8500
    assert partition(spec, m, m.dates[i + 3], result)["ok"]


def test_only_reconcile_the_documented_no_trade_ex_reference():
    raw = np.zeros(2, dtype=[("close", "f8"), ("prev_close", "f8")])
    raw["close"] = 101.33
    raw["prev_close"][1] = 100.03
    events = {1: {"cash": "1.3"}}
    day = np.array([20170727, 20170728])
    for traded, amount, expected in [
        (True, 1.3, 101.33),
        (False, 1.1, 101.33),
        (False, 1.3, 100.03),
    ]:
        fund_marks(
            "511230.XSHG", day, raw, np.array([0, amount]), events, [True, traded], Counter()
        )
        assert raw["close"][1] == expected
    assert raw["close"][1] + 1.3 == pytest.approx(raw["close"][0])
    assert events[1]["source"].endswith("AN201707240741136085_1.pdf")
