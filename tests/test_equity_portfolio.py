"""Portfolio accounting is the sum of isolated cash accounts, not a blend of return percentages."""

from datetime import date
from decimal import Decimal as D

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from quantagent.api import create_app
from quantagent.db import Problem
from quantagent.equity.portfolio import compose
from quantagent.equity.simulation import simulate
from quantagent.equity.spec import Basket, Sleeve
from quantagent.jobs import Request, enqueue, read_run
from quantagent.model import LocalModel
from quantagent.worker import Worker
from tests.equity_seed import CODES, ETF, sample, seed
from tests.test_api import HEADERS, HOST, TOKEN
from tests.test_equity import END, START, mandate, pick, retire
from tests.test_equity_store import ROOT


def basket(parts=None, **changes):
    base = parts or [
        (mandate(pick(), [(ETF, 30)], name="因子", min_fee=5), 55),
        (mandate(anchors=[(ETF, 50), (1, 50)], name="股基", frequency="quarterly", min_fee=5), 45),
    ]
    return Basket(
        **(
            dict(
                name="组合",
                capital="100000.01",
                start=START,
                end=END,
                benchmark=CODES[ETF],
                sleeves=[Sleeve(study=study, weight=w) for study, w in base],
            )
            | changes
        )
    )


def test_no_cross_financing_replay_each_rule_at_actual_capital_and_daily_netting():
    m = sample(flat=False)
    s = basket()
    result = compose(s, m)
    assert [r["stats"]["initial"] for r in result["members"]] == [D("55000.01"), D("45000")]
    a, b = [simulate(part, m) for part in s.investments()]
    assert (
        result["stats"]["reviews"] == 6
        and result["benchmark"]
        == simulate(mandate(benchmark=CODES[ETF], capital=s.capital), m)["benchmark"]
    )
    assert [v["run_id"] for v in result["members"]] == [a["run_id"], b["run_id"]]
    for tick, x, y in zip(result["curve"], a["curve"], b["curve"], strict=True):
        for field in ["value", "cash", "stock", "etf", "receivable", "frozen"]:
            assert tick[field] == x[field] + y[field]
        assert tick["cash"] >= 0
    stats = result["stats"]
    for field in ["initial", "ending", "trade_count", "trade_cost", "turnover", "pnl", "cash"]:
        assert stats[field] == a["stats"][field] + b["stats"][field]
    assert sum(p["contribution"] for p in result["members"]) == pytest.approx(
        stats["return_pct"], abs=1e-5
    )
    shared = next(x for x in result["positions"] if x["symbol"] == CODES[ETF])
    assert len(shared["members"]) == 2 and shared["shares"] == sum(
        v["shares"] for v in shared["members"]
    )
    assert result["correlations"][0][1] == result["correlations"][1][0]
    assert result["correlations"][1][1] == 1
    # A run cannot bake in a later change of composition.
    cut = date(2023, 8, 14)
    early = compose(s.model_copy(update=dict(end=cut)), m)
    assert early["curve"] == [v for v in result["curve"] if v["day"] <= cut]


def test_opposite_auction_trades_are_not_netted():
    m = sample()
    i = m.dates.index(START)
    j = m.dates.index(date(2023, 8, 1))
    m.change[i - 1, 0] = 0.2
    m.change[j - 1, 1] = 0.3
    m.close[j - 2 :, 0] = m.opening[j - 1 :, 0] = 80000
    m.lower[j - 1 :, 0] = 72000
    s = basket(
        [
            (mandate(pick(count=1), name="选股", min_fee=5), 50),
            (mandate(anchors=[(0, 50)], reserve_pct=50, name="再平衡", min_fee=5), 50),
        ]
    )
    result = compose(s, m)
    same = next(c for c in result["conflicts"] if c["day"] == m.dates[j])
    assert same["symbol"] == CODES[0] and same["bought"] > 0 and same["sold"] > 0
    assert result["stats"]["costs"]["commission"] == 5 * result["stats"]["trade_count"]


def test_small_accounts_diversification_and_extinction_do_not_borrow_funds():
    m = sample()
    s = basket(capital=1500)
    r = compose(s, m)
    assert r["stats"]["trade_count"] == 0 and r["stats"]["ending"] == 1500
    assert r["correlations"] == [[None, None], [None, None]]
    i = m.dates.index(START)
    retire(m, 1, i + 4)
    s = basket(
        [(mandate(anchors=[(1, 100)], name="退市", buy_gap_pct=0), 50), (mandate(name="独立"), 50)],
        benchmark=None,
        capital=100001,
    )
    r = compose(s, m)
    assert r["members"][0]["stats"]["return_pct"] == -100
    assert r["stats"]["return_pct"] <= -50 and r["stats"]["ending"] > 0
    assert not r["correlations"][0][1]
    assert r["stats"]["delistings"] == 1


def test_incompatible_components_cannot_be_ignored_or_renormalized():
    a = mandate(name="A")
    b = mandate(name="B")
    for items in [[(a, 100)], [(a, 50), (a, 50)], [(a, 50), (b, 45)], [(a, 50), (b, 55)]]:
        with pytest.raises(ValidationError):
            basket(items)
    with pytest.raises(ValidationError):
        basket(capital=D(".01"))
    with pytest.raises(Problem, match="股基"):
        m = sample()
        m.flags[m.dates.index(START) - 1, 1] = 0
        compose(basket(), m)


def test_compose_is_pinned_versioned_and_can_be_reviewed_without_trading(db):
    key = seed(db.folder)
    spec = basket(start="2022-05-04")
    payload = dict(study=spec.model_dump(mode="json"), fingerprint=key)
    with TestClient(
        create_app(db, TOKEN, start_worker=False), base_url=HOST, headers=HEADERS
    ) as client:
        url = ROOT + "/compose"
        before = client.get("/api/state").json()
        assert client.post(url, json=payload | dict(fingerprint="d" * 64)).status_code == 422
        assert client.post(ROOT + "/replay", json=payload).status_code == 422
        result = client.post(url, json=payload)
        assert result.is_success, result.text
        assert result.json()["fingerprint"] == key
        proof = client.post(ROOT + "/verify", json=payload | {"until": "2023-02-14"}).json()
        assert proof["ok"] and proof["run_id"] == result.json()["run_id"]
        assert set(proof["members"]) == {"因子", "股基"}
        assert proof["checks"]["curve"]["count"] == proof["early"]["sessions"]
        assert proof["checks"]["orders"]["count"] == sum(
            t["orders"]["count"] for t in proof["members"].values()
        )
        endpoint = ROOT + "/studies"
        saved = client.post(endpoint, json=payload["study"]).json()
        assert client.get(endpoint).json() == []
        assert client.get(endpoint + "?baskets=true").json() == [saved]
        assert client.post(endpoint, json=payload["study"]).status_code == 422
        record = endpoint + "/" + saved["id"] + "?version=1"
        assert client.put(record, json=payload["study"]["sleeves"][0]["study"]).status_code == 422
        assert client.request("DELETE", record, json={}).is_success
        after = client.get("/api/state").json()
        for field in ("portfolio", "strategies", "tasks", "assets"):
            assert before[field] == after[field]
    worker = Worker(db, model=LocalModel(enabled=False))
    with db.txn(write=True) as c:
        job = enqueue(
            c,
            Request(
                mode="backtest",
                question="组合复核",
                experiment=dict(study=payload["study"], fingerprints={"PANEL": key}),
            ),
        )
    assert worker.once()
    with db.txn() as c:
        result = read_run(c, job)
    assert result["state"] == "done", result["error"]
    text = "".join(v["text"] for v in result["report"]["facts"])
    assert "共同持有" in text and "收益贡献" in text and "样本内" in text


def test_post_trade_capacity_rejects_impossible_size_but_never_resizes_using_today_volume():
    m = sample()
    pos = m.dates.index(START)
    s = basket([(mandate(name="一"), 50), (mandate(name="二"), 50)], benchmark=None)
    m.volume[pos, 0] = 6000
    one = simulate(s.investments()[0], m)
    order = one["orders"][0]
    assert order["day_volume"] == 6000
    assert one["stats"]["peak_participation"]["pct"] == pytest.approx(
        100 * order["quantity"] / 6000, abs=1e-6
    )
    with pytest.raises(Problem, match="超过全天成交量"):
        compose(s, m)
    m.volume[pos, 0] = 1000000
    two = simulate(s.investments()[0], m)
    assert one["curve"] == two["curve"]
    assert two["orders"][0]["quantity"] == order["quantity"]
    assert compose(s, m)["stats"]["peak_participation"]["quantity"] == 2 * order["quantity"]
    m.volume[pos, 0] = order["quantity"] - 1
    with pytest.raises(Problem, match="未发布收益"):
        simulate(s.investments()[0], m)
