"""Independent checks of dated policies, booked capital, multiple trials and observation boundaries."""

from datetime import date
from decimal import Decimal as D

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from quantagent.allocation import service
from quantagent.allocation.analysis import WINDOWS, monthly, run_window
from quantagent.allocation.attribution import run_book
from quantagent.allocation.audit import path_checks
from quantagent.allocation.design import BASE, CATALOG, PROTOCOL, SHA, scale_costs
from quantagent.allocation.design import mandate as preset
from quantagent.allocation.inference import intervals, paired
from quantagent.api import create_app
from quantagent.db import Problem
from quantagent.equity.archive import UNCERTAIN
from quantagent.equity.policy import month_offsets, policy, risk_budget, risk_share
from quantagent.equity.simulation import simulate
from quantagent.equity.spec import Mandate
from quantagent.equity.verification import past_only, validate_prefix
from tests.equity_seed import ETF, sample, seed
from tests.test_api import HEADERS, HOST, TOKEN
from tests.test_equity import START, mandate, pick
from tests.test_equity_portfolio import basket

URL = "/api/lab/allocation"


def etfs(method="risk_budget", **options):
    return mandate(anchors=[(ETF + j, 25) for j in range(4)], rule=dict(method=method, **options))


def test_protocol_grid_is_unchanged_and_all_mandates_balance():
    assert SHA == "c51f7263efe121a7902cadb8b0e19d48a8fdf198b9027a0f0bcc82c0438e7714"
    assert len(CATALOG) == len(set(CATALOG)) == 115
    assert sum(bool(row.get("pair")) for row in CATALOG.values()) == 16
    for row in CATALOG.values():
        s = preset(row, *WINDOWS["full"])
        assert s.capital == 100000
        if isinstance(s, Mandate):
            assert s.ranked_pct == row["mix"].get("stock", 0)
            assert all(v.symbol in PROTOCOL["symbols"].values() for v in s.fixed)
            if s.selector:
                assert str(s.not_before) == "2021-01-01"
                assert {v.field: float(v.weight) for v in s.selector.factors} == PROTOCOL["stock"][
                    "weights"
                ]
        else:
            assert sum(v.capital for v in s.investments()) == 100000
    base = preset(CATALOG[BASE], *WINDOWS["full"])
    assert "not_before" not in base.model_dump() and "rule" not in base.model_dump()
    assert not base.selector and len(base.fixed) == 4


def test_budget_solution_on_diagonal_and_correlated_inputs():
    sig = np.array([0.1, 0.3, 0.02, 0.05])
    demand = np.array([0.4, 0.1, 0.3, 0.2])
    diagonal = np.diag(sig**2)
    expected = np.sqrt(demand) / sig
    np.testing.assert_allclose(risk_budget(diagonal, demand), expected / expected.sum())
    generator = np.random.default_rng(14)
    for _ in range(20):
        x = generator.normal(size=(4, 4))
        cov = x @ x.T + np.eye(4)
        w = risk_budget(cov, demand)
        assert w.min() > 0 and w.sum() == pytest.approx(1)
        np.testing.assert_allclose(risk_share(cov, w), demand, atol=1e-8)
    with pytest.raises(Problem, match="奇异"):
        risk_budget(np.ones((2, 2)), [1, 1])
    with pytest.raises(Problem, match="波动"):
        risk_budget(np.diag([1, 0]), [1, 1])


@pytest.mark.parametrize("method", ["risk_budget", "inverse_vol", "relative", "momentum", "trend"])
def test_no_post_signal_changes_and_physical_prefix(method):
    t = sample(flat=False)
    s = etfs(method)
    i = t.before_or_on(START) - 1
    original = policy(t, i, s)
    total = sum(original[0].values()) + D(str(original[1]["cash"]))
    assert total == 100 and original[1]["through"] == t.dates[i]
    if method == "risk_budget":
        assert all(v["risk"] == pytest.approx(25, abs=1e-5) for v in original[1]["assets"])
    short = simulate(
        s.model_copy(update={"end": date(2023, 9, 4)}),
        past_only(t, t.before_or_on(date(2023, 9, 4))),
    )
    full = simulate(s, t)
    assert all(c["ok"] for c in validate_prefix(full, short).values())
    t.change[i + 1 :, ETF:] = 0.7
    t.close[i + 1 :, ETF:] = 1
    assert policy(t, i, s) == original
    t.flags[i - 10, ETF] |= UNCERTAIN
    with pytest.raises(Problem, match="权益"):
        policy(t, i, s)


def test_trend_month_ends_and_rotation_idle_seats():
    t = sample()
    i = t.before_or_on(START) - 1
    assert [str(t.dates[k]) for k in month_offsets(t.dates, i, 3)] == [
        "2023-04-28",
        "2023-05-31",
        "2023-06-30",
    ]
    t.change[i, ETF:] = [-0.1, -0.2, 0.1, -0.05]
    weights, detail = policy(t, i, etfs("momentum"))
    assert weights[ETF + 2] == 50 and sum(weights.values()) == 50 and detail["cash"] == 50
    relative, _ = policy(t, i, etfs("relative"))
    assert relative[ETF + 3] == 50 and sum(relative.values()) == 100
    t.change[i, ETF:] = -0.1
    assert policy(t, i, etfs("momentum"))[1]["cash"] == 100
    t.change[:] = 0
    result = simulate(etfs("trend"), t)
    assert result["stats"]["trade_count"] == 0 and result["stats"]["ending"] == 100000


def test_risk_candidates_and_frozen_trained_weights_fail_closed():
    with pytest.raises(ValidationError):
        etfs("momentum", top=5)
    with pytest.raises(ValidationError):
        etfs("risk_budget", shrink_pct=-1)
    with pytest.raises(ValidationError):
        etfs("trend", months=0)
    with pytest.raises(ValidationError):
        mandate(anchors=[(ETF, 80), (ETF + 1, 20)], rule=dict(method="inverse_vol"))
    with pytest.raises(Problem, match="仅支持"):
        simulate(mandate(anchors=[(ETF, 50), (1, 50)], rule=dict(method="relative")), sample())
    with pytest.raises(ValidationError, match="隔离"):
        preset(CATALOG["stock10.monthly"], "2019-01-01", "2023-03-01")
    s = etfs()
    with pytest.raises(Problem, match="足够"):
        policy(sample(), 5, s)
    with pytest.raises(Problem, match="波动"):
        simulate(s, sample())


def test_custom_basket_actual_costs_and_daily_risk_attribution():
    t = sample(flat=False)
    first = etfs().model_copy(update=dict(name="分散", fee_bps=D("2"), min_fee=D(5)))
    hybrid = mandate(
        pick(), [(ETF, 20), (ETF + 1, 20)], name="选择", rule={"method": "momentum"}, min_fee=5
    )
    s = basket([(first, 40), (hybrid, 60)])
    metrics, r = run_window(t, s, history=True)
    assert path_checks(metrics, [int(x["value"] * 100) for x in r["curve"]]) == r["sessions"]
    assert scale_costs(s).sleeves[0].study.min_fee == 10
    h = metrics["risk"]["history"]
    assert "stock" in h and "cash" in h
    np.testing.assert_allclose(sum(np.array(v["weight"]) for v in h.values()), 100, atol=0.001)
    np.testing.assert_allclose(sum(np.array(v["target"]) for v in h.values()), 100, atol=0.001)
    risk = metrics["risk"]
    peak = risk["high_water"]
    assert round(sum(row["peak_to_trough"] for row in risk["rows"]), 2) == risk["decline"]
    assert risk["decline"] / peak * 100 == pytest.approx(metrics["max_drawdown"], abs=0.00001)
    assert metrics["blocked"] == sum(metrics["risk"]["blocked_by"].values())
    assert r["stats"]["trade_cost"] == sum(x["stats"]["trade_cost"] for x in r["members"])
    assert len(monthly(r)[0]) == 4 and metrics["rolling"][12] is None
    assert run_book(s, t)["run_id"] == r["run_id"]


def test_synchronized_bootstrap_constant_duplicates_and_dependence():
    a = np.random.default_rng(123).normal(size=35)
    b = np.stack([a, a, np.zeros_like(a), -a], axis=1)
    bands, q = intervals(b, 3)
    assert bands[2] is None and bands[1] == bands[0]
    assert q == pytest.approx(intervals(a[:, None], 3)[1])
    assert bands[0]["low"] == -bands[3]["high"]
    assert bands[0]["adjusted"] >= bands[0]["single"]
    with pytest.raises(Problem):
        intervals(b[:2], 3)

    def row(xs):
        period = dict(start="a", end="b", monthly=xs, return_pct=2, stress=dict(return_pct=2))
        return dict(early=period, late=period, full=period, years=[dict(return_pct=3)] * 6)

    items = {BASE: row(a), "other": row(a + 1)}
    assert paired(items)["passed"] == 0
    assert items["other"]["reference"]["bands"] == [None, None]


def test_endpoints_save_and_remove_observation_without_creating_orders(db):
    key = seed(db.folder)
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST) as client:
        for tail in ("", "/watch", "/status"):
            assert client.get(URL + tail).status_code == 401
        client.headers.update(HEADERS)
        before = client.get("/api/state").json()
        home = client.get(URL).json()
        assert len(home["templates"]) == 115 and home["report"] is None
        assert client.post(URL, json={"fingerprint": key}).status_code == 422
        s = etfs()
        payload = dict(fingerprint=key, study=s.model_dump(mode="json"))
        assert (
            client.post(URL + "/replay", json={**payload, "fingerprint": "0" * 64}).status_code
            == 422
        )
        compare = client.post(
            URL + "/replay", json={**payload, "control": etfs("trend").model_dump(mode="json")}
        ).json()
        assert compare["candidate"]["calendar"] == compare["baseline"]["calendar"]
        assert compare["candidate"]["cycles"][0]["policy"]["method"] == "risk_budget"
        saved = client.post(URL + "/watch", json=payload)
        assert saved.status_code == 201
        watch = saved.json()
        assert date.fromisoformat(watch["parameters"]["first"]) > service.today()
        assert client.post(URL + "/watch", json=payload).status_code == 422
        assert client.get(URL + "/watch").json() == [watch]
        path = URL + "/watch/" + watch["id"]
        assert client.get(path).json()["waiting"]
        assert client.delete(path, headers={"Origin": "https://external.test"}).status_code == 403
        assert client.request("DELETE", path, json={}).is_success
        assert client.get(path).status_code == 422
        after = client.get("/api/state").json()
        for k in ("portfolio", "runs", "strategy"):
            assert before[k] == after[k]


def test_prospective_starts_after_both_today_and_the_available_tape(db, monkeypatch):
    t = sample(flat=False)
    target = date(2023, 5, 3)
    old = past_only(t, t.before_or_on(target))
    monkeypatch.setattr(service, "today", lambda: date(2023, 6, 6))
    with db.txn(write=True) as c:
        item = service.seal(c, etfs(), old)
        read = service.read_watch(c, item["id"])
        assert read["parameters"]["first"] == "2023-07-01"
        assert read["parameters"]["last"] == "2024-06-30"
    assert service.observe(read, t)["waiting"]
    monkeypatch.setattr(service, "today", lambda: date(2023, 8, 18))
    v = service.observe(read, t)
    assert not v["waiting"] and not v["complete"]
    assert v["candidate"]["calendar"][0] == START
    assert v["candidate"]["calendar"][-1] == date(2023, 8, 18)
    with db.txn(write=True) as c:
        c.execute(
            "UPDATE settings SET value=replace(value, 'risk_budget','inverse_vol') WHERE key=?",
            (service.PREFIX + item["id"],),
        )
        with pytest.raises(Problem):
            service.read_watch(c, item["id"])
        with pytest.raises(Problem):
            service.watches(c)


def test_two_strategy_replays_use_same_capital_at_endpoints_and_inner_weights():
    t = sample(flat=False)
    a = etfs().model_copy(update=dict(name="A"))
    b = etfs("momentum").model_copy(update=dict(name="B"))
    plan = basket([(a, "62.35"), (b, "37.65")])
    grid = service.split_check(plan, t)["rows"]
    assert [r["weight"] for r in grid] == [100, 80, 75, 62.35, 50, 25, 20, 0]
    assert grid[3]["return_pct"] == run_book(plan, t)["stats"]["return_pct"]
    assert grid[0]["cash_by_strategy"] == [grid[0]["cash"], None]
    assert grid[-1]["cash_by_strategy"] == [None, grid[-1]["cash"]]
    replay = run_book(plan, t)
    assert [service.mean_cash(m["curve"]) for m in replay["members"]] == grid[3]["cash_by_strategy"]
    for i, day in enumerate(replay["curve"]):
        for key in ("cash", "receivable"):
            assert day[key] == sum(m["curve"][i][key] for m in replay["members"])
    for idx, m in [(0, a), (-1, b)]:
        full = m.model_copy(update={"capital": plan.capital, "benchmark": plan.benchmark})
        assert grid[idx]["run_id"] == simulate(full, t)["run_id"]
    with pytest.raises(Problem, match="两条"):
        service.split_check(basket([(a, 20), (b, 70), (mandate(), 10)]), t)
