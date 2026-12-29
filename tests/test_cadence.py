"""Quick comparison uses identical chronological inputs, with no market or portfolio mutation."""

from datetime import date, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from quantagent.allocation import cadence, sample
from quantagent.allocation.four_assets import BASKET, fixed_rule
from quantagent.api import create_app
from quantagent.backtest import simulate
from quantagent.db import Problem, now
from quantagent.history import Bar, History, Series
from quantagent.studies import Study
from tests.test_api import HEADERS, HOST, TOKEN

PATH = "/api/lab/allocation/cadence"


def fill(folder, skip=(), *, gap=False):
    history = History(folder)
    first = date(2023, 1, 2)
    for idx, (symbol, label) in enumerate(BASKET):
        if symbol in skip:
            continue
        days = [first + timedelta(days=n) for n in range(idx, 425 - idx)]
        prices = [
            Bar(day=day, open="3.1", close=str(Decimal(3) + Decimal(n % 7) / 100))
            for n, day in enumerate(days)
            if day.weekday() < 5 and not (gap and idx == 0 and n == 29)
        ]
        history.save(
            Series(symbol=symbol, name=label, fetched=now(), bars=prices, dividends=[], splits=[])
        )
    return history


def replay(frequency, capital=100_000, weights=(25,) * 4):
    rule = fixed_rule("校验", frequency, capital, list(weights), sample.START, sample.END)
    return simulate(rule, sample.Sample())


def test_simple_comparison_does_not_contact_a_remote_service_or_change_the_book(db, monkeypatch):
    def no_network(*args, **kwargs):
        pytest.fail("The read-only comparison must not download quotes")

    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST) as client:
        monkeypatch.setattr("socket.socket.connect", no_network)
        assert client.get(PATH).status_code == 401
        client.headers.update(HEADERS)
        before = client.get("/api/state").json()
        desk = client.get("/api/lab/allocation").json()
        assert desk["error"] is None and desk["market"] is None
        files = set(db.folder.rglob("*"))
        result = client.get(PATH).json()
        assert result["synthetic"] and len(result["missing"]) == 4
        assert result["sources"] == result["dates"] == result["spans"] == []
        assert result["sessions"] == 522
        for item in result["rows"]:
            single = replay(item["key"])
            assert item["study"] is None
            assert [point[1] for point in item["curve"]] == [p["drawdown"] for p in single["curve"]]
            assert [round((float(point[0]) / 100_000 - 1) * 100, 6) for point in item["curve"]] == [
                p["return_pct"] for p in single["curve"]
            ]
            assert Decimal(item["ending"]) == single["stats"]["ending"]
            assert Decimal(item["cost"]) == single["stats"]["trade_cost"]
        assert client.get(PATH + "?source=unsupported").status_code == 422
        assert client.get(PATH + "?years=2").status_code == 422
        assert client.get(PATH + "?source=local").status_code == 422
        assert client.get(PATH + "?source=sample&years=1").status_code == 422
        assert set(db.folder.rglob("*")) == files
        after = client.get("/api/state").json()
        for key in ("portfolio", "strategies", "months", "runs", "tasks"):
            assert after[key] == before[key]


def test_each_rule_replays_the_identical_public_snapshot_once_per_symbol(db, monkeypatch):
    prices = fill(db.folder, gap=True)
    load = prices.get
    seen = []

    def observe(symbol):
        seen.append(symbol)
        return load(symbol)

    monkeypatch.setattr(prices, "get", observe)
    result = cadence.compare(prices)
    assert seen == [s for s, _ in BASKET]
    assert not result["synthetic"] and result["missing"] == []
    assert result["dates"][0] == date(2023, 1, 6)
    assert result["dates"][-1] == date(2024, 2, 27)
    assert result["spans"] == [1]
    assert sum(s["missing"] for s in result["sources"]) == 1
    for row in result["rows"]:
        rules = Study.model_validate(row["study"])
        replay = simulate(rules, prices)
        assert result["dates"] == [entry["day"] for entry in replay["curve"]]
        assert row["curve"] == [[p["value"], p["drawdown"]] for p in replay["curve"]]
        assert row["ending"] == replay["stats"]["ending"]
        assert row["cost"] == replay["stats"]["trade_cost"]
        assert sum(row["constraints"].values()) == len(replay["unfilled"])
        assert rules.capital == result["capital"] == 100_000
        assert rules.benchmark is None
        assert all(target.weight == 25 for target in rules.parts[0].targets)
    short = cadence.compare(prices, "local", 1)
    assert short["dates"][0] >= date(2023, 2, 27)
    assert short["dates"][-1] == result["dates"][-1]
    with pytest.raises(Problem, match="共同覆盖"):
        cadence.compare(prices, "local", 3)


def test_partial_or_developer_data_can_never_masquerade_as_a_complete_backtest(db):
    symbol = BASKET[1][0]
    partial = fill(db.folder, skip=(symbol,))
    sample = cadence.compare(partial)
    assert sample["synthetic"] and not sample["sources"]
    assert [item["symbol"] for item in sample["missing"]] == [symbol]
    with pytest.raises(Problem, match="尚未备齐"):
        cadence.compare(partial, "local")
    prices = fill(db.folder)
    assert cadence.compare(prices, preview=True)["synthetic"]
    with pytest.raises(Problem, match="预览"):
        cadence.compare(prices, "local", preview=True)
    assert cadence.anniversary(date(2024, 2, 29), -12) == date(2023, 2, 28)


def test_custom_capital_excludes_zero_weights_and_replays_practice_at_the_same_cost(db):
    config = {"capital": 81234, "weights": [40, 30, 0, 30]}
    bond = BASKET[2][0]
    fill(db.folder, skip=(bond,))
    with TestClient(
        create_app(db, TOKEN, start_worker=False), base_url=HOST, headers=HEADERS
    ) as client:
        assert client.get(PATH).json()["synthetic"]
        computed = client.post(PATH, json=config).json()
        assert computed["capital"] == 81234 and computed["weights"] == config["weights"]
        assert not computed["synthetic"] and not computed["missing"]
        assert all(s["symbol"] != bond for s in computed["sources"])
        assert len(computed["sources"]) == 3
        for row in computed["rows"]:
            # Every open here is above its buy limit. Do not silently score cash as exposure.
            assert len(row["unfunded"]) == 3 and bond not in row["unfunded"]
            if row["key"] == "hold":
                assert row["count"] == 0
            assert row["study"]["capital"] == "81234"
            assert len(row["study"]["parts"][0]["targets"]) == 3
        synthetic = client.post(PATH + "?source=sample", json=config).json()
        for row in synthetic["rows"]:
            single = replay(row["key"], **config)
            assert Decimal(row["ending"]) == single["stats"]["ending"]
            assert Decimal(row["cost"]) == single["stats"]["trade_cost"]
        for invalid in (
            {"capital": 9999},
            {"capital": "100000"},
            {"weights": [50, 50]},
            {"weights": [50, 51, 0, -1]},
            {"weights": [0.5, 0.5, 99, 0]},
            {"frequency": "daily"},
            {"account": 1},
            {"weights": [50, 50, 0, 1]},
            {"weights": [0, 100, 0, False]},
            {"capital": True},
        ):
            assert client.post(PATH, json=invalid).status_code == 422
        assert not client.get("/api/state").json()["portfolio"]["count"]


def test_only_positive_targets_without_an_opening_lot_warn_the_user(db):
    for weights in ([5, 45, 25, 25], [50, 25, 0, 25]):
        budget = cadence.Budget(capital=13_000, weights=weights)
        report = cadence.compare(History(db.folder), "sample", budget=budget)
        for row in report["rows"]:
            assert row["unfunded"] == ([BASKET[2][0]] if weights[2] else [])


def test_buy_and_hold_waits_in_cash_if_a_lot_is_too_expensive(db):
    budget = cadence.Budget(capital=10_000, weights=[0, 0, 100, 0])
    report = cadence.compare(History(db.folder), "sample", budget=budget)
    hold = next(r for r in report["rows"] if r["key"] == "hold")
    assert hold["unfunded"] == [BASKET[2][0]]
    assert hold["opening_cash"] == hold["ending"] == 10_000
    assert hold["cost"] == hold["drawdown"] == hold["count"] == 0
