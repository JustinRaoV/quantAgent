"""Independent financial identities, time alignment, privacy and an optional local-data replay."""

from __future__ import annotations

import math
import os
from decimal import Decimal as D
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from quantagent.allocation.cycles import CAPITAL, END, PLANS, PROTOCOL_ID, START, add, months
from quantagent.allocation.cycles.annual import annual_data, extract_annual
from quantagent.allocation.cycles.daily import marks
from quantagent.allocation.cycles.evidence import decompose, detrend
from quantagent.allocation.cycles.fund_archive import CODES, frozen_funds, open_funds
from quantagent.allocation.cycles.metrics import measure, mix, rolling
from quantagent.allocation.cycles.panel import Panel, fx_adjust, par_model, returns
from quantagent.allocation.cycles.parse import csi, daily_to_monthly, sge_close, unique
from quantagent.allocation.cycles.premiums import mark
from quantagent.allocation.cycles.rates import bill_returns, gap_table, price_return
from quantagent.allocation.cycles.regimes import changes
from quantagent.allocation.cycles.sources import (
    Snapshot,
    catalogue,
    private_write,
    validate_payload,
)
from quantagent.allocation.cycles.stress import replace_growth
from quantagent.allocation.cycles.study import check, read, run
from quantagent.allocation.cycles.validation import BOOKS, linked
from quantagent.allocation.design import CATALOG
from quantagent.api import create_app
from quantagent.db import Problem
from quantagent.equity import archive
from scripts.compare_bond_lots import MODES, hold, lots
from tests.test_api import HEADERS, HOST, TOKEN

URL = "/api/lab/allocation/cycles"


def test_fixed_protocol_and_fund_links():
    assert PROTOCOL_ID == "b637cfe0f781309b3fd05176efc05ec0ad0bf98f7d9fe77874dd5f186b5d9944"
    assert len(months(START, END)) == 251
    assert add("2000-01", -1) == "1999-12" and add("1998-12", 15) == "2000-03"
    assert len(PLANS) == 15 and CAPITAL == 100000
    for weights in PLANS.values():
        assert math.fsum(weights.values()) == 100 and min(weights.values()) > 0
    for k in ("equalCN", "weather", "split"):
        us = k.removesuffix("CN") + "US"
        expected = PLANS[k].copy()
        expected["us7"] = expected.pop("cn7")
        assert PLANS[us] == expected
    keymap = {"us": "ndx", "gov": "cn5", "long": "cn7", "cn": "broad"}
    for name, local in BOOKS.items():
        for freq in ("monthly", "quarterly", "semiannual", "annual"):
            rule = CATALOG[local + "." + freq]
            assert {keymap.get(k, k): v for k, v in rule["mix"].items()} == PLANS[name]
    assert len(catalogue()) == 267
    assert all(s.url.startswith("https://") for s in catalogue().values())


def test_total_return_fx_and_interest_are_not_prices():
    assert fx_adjust({"x": 0.1, "y": 0.4}, {"x": -0.1}) == pytest.approx({"x": -0.01})
    assert returns({"2000-02": 100, "2000-04": 102}) == {}
    rates = {"1999-12": 4, "2000-01": 4, "2000-02": 5, "2000-03": 3}
    r = par_model(rates, 10)
    assert r["2000-01"] == pytest.approx(1.02 ** (1 / 6) - 1)
    assert r["2000-02"] < par_model(rates, 5)["2000-02"] < 0
    assert r["2000-03"] > 0
    assert price_return(4.5, 0, 10) == pytest.approx(0.045)
    assert price_return(1, -100, 5) == pytest.approx(0.05)
    assert price_return(4.93, 100, 10) < 0
    assert bill_returns(
        {"2020-02": 3, "2020-03": 3}, {"2020-02": "2020-02-29", "2020-03": "2020-03-31"}
    )["2020-03"] == pytest.approx((1 + 0.03 * 91 / 365) / (1 + 0.03 * 60 / 365) - 1)
    assert (1 + 0.01584) / (1 + 0.0493) - 1 == pytest.approx(-0.0318879, abs=1e-7)


def test_preceding_us_mark_and_missing_month():
    values = {"2007-01-30": 100, "2007-01-31": 112, "2007-02-01": 122}
    assert list(marks(values, ["2007-01-31", "2007-02-01"], previous=True)) == [100, 112]
    assert list(marks(values, ["2007-01-31", "2007-02-01"])) == [112, 122]
    assert daily_to_monthly(values)[0] == {"2007-01": 112}
    with pytest.raises(Problem):
        marks(values, ["2007-03-01"])
    with pytest.raises(Problem):
        Panel(r={"asset": {}}).take("asset", ["2000-01"])
    with pytest.raises(Problem):
        unique(values, "2007-01-31", 150)
    with pytest.raises(Problem):
        unique(values, "2007-02-02", float("nan"))


def test_drop_placeholder_and_check_official_dates():
    class Source:
        def json(self, key):
            return dict(
                success=True,
                data=[
                    dict(
                        tradeDate=d,
                        indexCode="H20269",
                        indexNameCnAll="中证红利低波动全收益指数",
                        close=x,
                    )
                    for d, x in [("19900101", 1000), ("20051230", 1000), ("20060125", 1100)]
                ],
            )

    assert csi(Source(), "div")[0] == {"2005-12": 1000, "2006-01": 1100}
    with pytest.raises(Problem):
        csi(Source(), "broad")
    html = """<h1>2018年1月31日</h1><table><tr><th>品种</th><th>开盘</th><th>最高</th>
        <th>最低</th><th>收盘</th></tr><tr><td>Au99.99</td><td>6</td><td>7</td>
        <td>3</td><td>5</td></tr></table>"""
    assert sge_close(html, "2018-01-31") == 5
    with pytest.raises(Problem):
        sge_close(html, "2018-01-30")
    with pytest.raises(Problem):
        sge_close(html.replace(">5<", ">8<"), "2018-01-31")


def test_listing_switch_uses_returns_and_no_missing_value_fallback():
    t = months("2017-01", "2017-04")
    p = Panel(
        r={"asset": dict.fromkeys(t, 0.1), "etf_asset": dict.fromkeys(t[2:], -0.2)},
        funds={"asset": {"first": t[2]}},
    )
    assert np.allclose(linked(p, {"asset": 100}, t), [0.1, 0.1, -0.2, -0.2])
    with pytest.raises(Problem):
        linked(p, {"asset": 100}, t, actual=True)
    p.r["etf_asset"].pop(t[-1])
    with pytest.raises(KeyError):
        linked(p, {"asset": 100}, t)


def test_self_financing_costs_and_calendar_drift():
    t = months("2024-01", "2024-04")
    p = Panel(
        r={"a": dict(zip(t, [0.2, 0.2, -0.1, -0.1], strict=True)), "cash": dict.fromkeys(t, 0.0)}
    )
    w = {"a": 50, "cash": 50}
    x = mix(p, w, t, every=3)
    assert np.allclose(x, [0.10, 0.12 / 1.1, -0.072 / 1.22, -0.05])
    assert np.allclose(mix(p, w, t), [0.10, 0.1, -0.05, -0.05])
    assert mix(p, {"a": 100}, t, friction=1)[0] == pytest.approx(
        1.2 * (1 - 0.004) ** (1 / 12) / 1.0004 - 1
    )
    assert np.allclose(mix(p, {"cash": 100}, t, friction=2), 0)
    assert np.allclose(mix(p, w, t[:3], every=3, friction=1), mix(p, w, t, every=3, friction=1)[:3])
    with pytest.raises(Problem):
        mix(p, {"a": 105, "cash": -5}, t)
    with pytest.raises(Problem):
        mix(p, {"a": 99}, t)


def test_peak_recovery_overlap_and_purchasing_power():
    t = months("1999-12", "2000-05")
    x = np.array([-0.2, 0.25, 0.2, -0.1, -0.1, 0.01])
    prices = np.r_[1, np.ones(len(t)) * 1.1]
    row = measure(x, t, prices=prices, detail=True)
    assert row["drawdown"] == -20 and row["peak"] == "1999-11"
    assert row["trough"] == "1999-12" and row["recovered"] == "2000-01"
    assert row["underwater"] == row["openMonths"] == 3 and row["waitTo"] is None
    assert row["realFinal"] == pytest.approx(row["final"] / 1.1, abs=0.01)
    h = rolling(x, t, 3, prices)
    assert h["n"] == 4 and h["disjoint"] == 2 and h["loss"] == 2 and h["disjointLoss"] == 1
    assert rolling(x, t, 12, prices) is None
    p = Panel(r={"a": dict(zip(t, x, strict=True)), "cash": dict.fromkeys(t, 0.0)})
    contrib = decompose(p, x / 2, t, {"a": 50, "cash": 50}, measure(x / 2, t, detail=True))
    assert contrib["a"]["volatility"] == 100 and contrib["cash"]["corr"] is None
    assert np.prod(1 + detrend(x)) == pytest.approx(1)
    assert np.prod(1 + replace_growth(x, 4)) == pytest.approx(1.04**0.5)
    assert np.std(np.log1p(x)) == pytest.approx(np.std(np.log1p(detrend(x))))


def test_spread_label_is_before_return_and_counts_disjoint():
    t = months("2001-01", "2012-01")
    a = dict.fromkeys(t, 1.0)
    b = dict(a)
    b[t[0]] = b[t[1]] = 2.0
    gain = np.zeros(len(t) - 1)
    gain[0] = 0.05
    gain[-1] = 0.8
    x = gap_table(t, a, b, gain, gain * 0)[0]
    assert x["wins"] == 1 and x["n"] == 2 and x["disjoint"] == 1
    assert x["summary"]["avg"] == 2.5
    p = Panel(
        levels={
            "cnGDP": {"2020-12": 1.2, "2021-03": 1.1},
            "cpi": {"2019-12": 100, "2020-03": 100, "2020-12": 102, "2021-03": 102.5},
        },
        gdp_vintage={"2020-12": "old", "2021-03": "new"},
    )
    c = changes(p, "CN", "2021-03")
    assert c["vintageChange"] and c["dg"] == -0.1 and c["di"] == 0.5


def test_only_current_shares_are_revalued():
    z = mark(20700, 181073.99, 71, dict(close=2.162, nav=1.8078))
    assert z["revised"] == 173742.05 and z["gap"] == 7331.94
    assert mark(0, 100000, 12, dict(close=2, nav=1))["impact"] == 0


def test_annual_usd_data_are_separate_and_verified():
    def row(cells):
        return "<tr>" + "".join(f"<td>{v}</td>" for v in cells) + "</tr>"

    html = row(
        ["Year", "S&P 500", "US", "3-month T.Bill", "US Bond", "Baa", "RE", "Gold*"] + ["End"] * 7
    )
    html += "".join(row([str(y)] + ["0%"] * 7 + ["100"] * 7) for y in range(1928, 2026))

    class Source:
        def text(self, key):
            return extract_annual(html.encode()).decode()

    x, gap = annual_data(Source())
    assert x.shape == (97, 4) and not x.any() and not gap
    with pytest.raises(ValueError):
        extract_annual(b"<table>empty</table>")
    with pytest.raises(ValueError):
        validate_payload("spot", b"unavailable")


def test_closed_input_and_authenticated_read_only_api(db, tmp_path):
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST) as client:
        assert client.get(URL).status_code == 401
        client.headers.update(HEADERS)
        assert client.get(URL).json() == {"report": None}
        assert client.post(URL, json={}).status_code == 405
        f = db.folder / "cycle-study"
        f.mkdir(mode=0o700)
        payload = f / "research.json"
        private_write(payload, b'{"id":"incorrect"}')
        assert client.get(URL).status_code == 422
        assert payload.read_bytes() == b'{"id":"incorrect"}'
        payload.unlink()
        payload.symlink_to(tmp_path / "outside")
        with pytest.raises(Problem):
            read(db.folder)
    root = tmp_path / "snapshot"
    root.mkdir()
    with pytest.raises(Problem):
        Snapshot(root)
    (root / "sources.json").write_text("{}")
    with pytest.raises(Problem):
        Snapshot(root)
    for text in ('{"x":', '{"x":0}', "null", "123", "[]"):
        (root / "sources.json").write_text(text)
        with pytest.raises(Problem):
            Snapshot(root)


def test_invalid_frozen_row_and_tampering(monkeypatch, tmp_path):
    import json

    from quantagent.allocation.cycles import sources

    f = tmp_path / "sources.json"
    key = "xndx"
    ref = catalogue()[key]
    monkeypatch.setattr(sources, "catalogue", lambda: {key: ref})
    (tmp_path / key).write_bytes(b"test")
    row = {
        "at": "2026-12-28T01:00:00+00:00",
        "url": ref.url,
        "method": "GET",
        "body": "",
        "sha256": sources.digest(b"test"),
    }
    for broken in (
        None,
        [],
        {},
        row | {"sha256": "unknown"},
        row | {"at": "1"},
        row | {"url": ""},
        row | {"private": "sensitive"},
    ):
        f.write_text(json.dumps({key: broken}))
        with pytest.raises(Problem):
            Snapshot(tmp_path)
    f.write_text(json.dumps({key: row}))
    snap = Snapshot(tmp_path)
    assert snap.raw(key) == b"test"
    (tmp_path / key).write_bytes(b"changed")
    with pytest.raises(Problem):
        snap.raw(key)


@pytest.mark.skipif(not os.getenv("QA_CYCLE_STUDY"), reason="optional frozen public data")
def test_installed_public_data_reproducible_offline(monkeypatch):
    def fail(*args, **kwargs):
        raise AssertionError("no network in replay")

    monkeypatch.setattr("httpx.Client.send", fail)
    base = Path(os.environ["QA_CYCLE_STUDY"])
    v = run(base, verify=True, progress=lambda _: None)
    result = read(base)
    assert v["verified"] and v["id"] == result["id"] and v["entries"] == 1062
    assert v["quarters"] == 83 and v["months"] == 251
    assert round(result["windows"]["all"]["rows"]["equal"]["drawdown"], 1) == -31.1
    assert (
        result["validation"]["windows"]["previous"]["rows"]["equal"]["book"]["metrics"]["final"]
        == 181073.99
    )
    assert result["validation"]["navs"]["ndx"]["latest"]["date"] == "2026-11-30"
    result["regimes"]["returns"]["equal"][0] += 1
    with pytest.raises(Problem):
        check(result)
    result["regimes"]["returns"]["equal"][0] -= 1
    result["bonds"]["permanent"]["monthly"][1] += 1
    with pytest.raises(Problem):
        check(result)
    result["bonds"]["permanent"]["monthly"][1] -= 1
    check(result)
    result["monthly"]["equal"][1] += 1
    with pytest.raises(Problem):
        check(result)


def test_fund_archive_projects_columns_actions_and_ignores_future_snapshots(tmp_path):
    parent = tmp_path / "equity"
    data = parent / "staging"
    data.mkdir(parents=True)
    root = tmp_path / "cycle-study"
    root.mkdir(mode=0o700)
    dates = ["2015-01-05", "2015-01-06", "2026-11-30", "2026-12-01"]
    assets = [dict(symbol="000001.SZ", board="主板", kind="stock", listed=dates[0])]
    assets.extend(dict(symbol=s, board="ETF", kind="etf", listed=dates[0]) for s in sorted(CODES))
    meta = {
        "assets": assets,
        "actions": [
            dict(i=1, col=0, cash="1"),
            dict(i=1, col=4, cash="2"),
            dict(i=3, col=2, cash="3"),
        ],
        "dates": dates,
        "summary": {"first": dates[1]},
    }
    columns = archive.matrices(data / archive.DATA, (len(dates), len(assets)), create=True)
    for x in columns.values():
        x[:] = np.arange(len(dates) * len(assets)).reshape(len(dates), len(assets))
        x.flush()
    ident = archive.seal(data, meta)
    data.rename(parent / ident)
    (parent / "current").write_text(ident)
    with pytest.raises(Problem):
        frozen_funds(tmp_path, root, verify=True)
    assert not (root / "etf").exists()
    t = frozen_funds(tmp_path, root, verify=False)
    assert len(t.dates) == 3 and t.meta["parent"] == ident
    assert set(t.index) == CODES and t.meta["actions"] == [dict(i=1, col=3, cash="2")]
    for k, z in columns.items():
        np.testing.assert_array_equal(getattr(t, k), z[:3, 1:])
    (parent / "current").write_text("unavailable")
    assert frozen_funds(tmp_path, root, verify=True).fingerprint == t.fingerprint
    with (root / "etf" / archive.DATA).open("r+b") as out:
        out.write(b"\x03")
    with pytest.raises(Problem):
        open_funds(root)


def test_bond_budget_and_nearest_pair():
    five, ten = D("14147"), D("13602.6")
    assert lots(100000, five, ten, joint=False) == (1, 2)
    assert lots(100000, five, ten, joint=True) == (1, 3)
    assert lots(100000, 15000, 10000, joint=True) == (1, 4)
    assert lots(10000, five, ten, joint=True) == (0, 0)
    with pytest.raises(Problem):
        lots(100000, 0, ten, joint=True)
    for amount in range(50000, 500001, 5000):
        x, y = lots(amount, five, ten, joint=True)
        assert x * five + y * ten <= D("0.55") * amount
        assert abs(amount * D("0.15") - x * five) < five
        assert abs(amount * D("0.40") - y * ten) < ten
        valid = []
        for j in range(int(amount * D("0.55") / ten) + 1):
            for i in range(int((amount * D("0.55") - j * ten) / five) + 1):
                u = D("0.15") * amount - i * five
                v = D("0.40") * amount - j * ten
                if abs(u) < five and abs(v) < ten:
                    valid.append((u * u + u * v + v * v, j, i))
        assert (y, x) == min(valid)[1:]


@pytest.mark.skipif(not os.getenv("QA_CYCLE_STUDY"), reason="optional frozen public data")
def test_bond_rounding_preserves_frozen_monthly_and_does_not_mutate_tape():
    tape = open_funds(Path(os.environ["QA_CYCLE_STUDY"]) / "cycle-study")

    def run_mode(mode):
        return hold(tape, "2019-02", END, mode)

    a, b, c = map(run_mode, MODES)
    assert (a["期末元"], b["期末元"], c["期末元"]) == (194223.11, 193385.02, 196146.19)
    assert c["国债均仓百分比"] == pytest.approx(48.936588)
    assert c["债仓平均绝对偏离百分点"] < a["债仓平均绝对偏离百分点"]
    assert c["高于55的交易日百分比"] > 0
    assert a == run_mode(MODES[0])
