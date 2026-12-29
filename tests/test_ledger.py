import sqlite3
from datetime import date, timedelta
from decimal import Decimal as D

import pytest
from hypothesis import given
from hypothesis import strategies as st
from pydantic import ValidationError

from quantagent.analytics import irr, portfolio, simulate
from quantagent.db import Problem, save_setting, today
from quantagent.ledger import Book, add_entry, mark, void_entry, void_mark
from quantagent.types import Entry, Policy, Price, Scenario

A = "510300.SH"
B = "TEST.US"
d1 = date(2024, 1, 1)
d2 = d1 + timedelta(days=1)
d3 = d2 + timedelta(days=1)


def add(c, kind, day=d1, account=1, **kw):
    return add_entry(
        c, Entry(account=account, kind=kind, day=day, ref=kw.pop("ref", str(c.total_changes)), **kw)
    )[0]


def quote(c, symbol, price, day=d1, **kw):
    return mark(c, Price(symbol=symbol, price=price, day=day), **kw)


def test_empty(c):
    p = portfolio(c)
    assert p["series"] == [] and p["count"] == 0 and p["pnl"] is None and p["twr"] is None
    assert p["value"] == 0 and not p["risks"]


def test_pnl_fee_partial_sale_split_income(c):
    add(c, "deposit", amount=1000)
    add(c, "buy", symbol=A, quantity=100, price=4, fee=5)
    add(c, "buy", symbol=A, quantity=100, price=5, fee=5)
    add(c, "sell", d2, symbol=A, quantity=50, price=5, fee=1)
    add(c, "dividend", d2, symbol=A, amount=12, fee=2)
    add(c, "interest", d2, amount=1)
    add(c, "fee", d2, amount=1)
    add(c, "split", d3, symbol=A, quantity=300)
    p = portfolio(c, d3)
    assert p["value"] is None and p["priced"] == 349 and p["gaps"] == {A: "missing"}
    quote(c, A, "2.50", d3)
    p = portfolio(c, d3)
    assert p["cash"] == 349 and p["value"] == 1099 and p["pnl"] == 99
    assert p["twr"] == D("9.9")
    pos = p["positions"][0]
    assert pos["quantity"] == 300 and pos["realized"] == D("21.50")
    assert pos["basis"] == D("682.5") and pos["unrealized"] == D("67.5") and pos["income"] == 10
    assert p["accounts"][0]["fees"] == 14
    assert portfolio(c, d1)["value"] == 1090


def test_twr_deposits_begin_withdrawals_end(c):
    add(c, "open", symbol=A, quantity=100, price=10, cost=8)
    quote(c, A, 11, d2)
    add(c, "deposit", d2, amount=1000)
    add(c, "withdraw", d2, amount=900)
    quote(c, A, 10, d3)
    p = portfolio(c, d3)
    assert p["net"] == 1100 and p["pnl"] == 0
    assert p["series"][1]["twr"] == 5
    assert p["twr"] == D("-3.75") and p["max_drawdown"] == D("-8.333333")
    assert p["positions"][0]["unrealized"] == 200
    assert portfolio(c, d1)["pnl"] == 0


def test_unknown_basis_not_zero(c):
    add(c, "open", symbol=A, quantity=2, price=20)
    add(c, "sell", d2, symbol=A, quantity=1, price=25)
    p = portfolio(c, d2)
    assert (
        p["pnl"] == 10
        and p["positions"][0]["unrealized"] is None
        and p["positions"][0]["realized"] is None
    )


def test_fx_flow_gaps_and_internal_transfer(c):
    add(c, "deposit", amount=1000)
    add(c, "deposit", account=3, amount=10)
    add(c, "transfer", d2, destination=3, amount=700, received=100, fee=5)
    add(c, "buy", d2, account=3, symbol=B, quantity=10, price=10)
    p = portfolio(c, d2)
    assert p["value"] is None and p["cash"] is None and p["net"] is None
    assert p["largest_weight"] is None and p["pnl"] is None and p["twr"] is None
    quote(c, "FX.USD", 7, d2)
    p = portfolio(c, d2)
    assert p["value"] == 1065 and p["pnl"] is None and p["flow_gaps"]
    quote(c, "FX.USD", 7, d1)
    quote(c, "FX.USD", 8, d3)
    p = portfolio(c, d3)
    assert p["cash"] == 375 and p["value"] == 1175 and p["net"] == 1070
    assert p["pnl"] == 105 and p["twr"] == D("9.813084")
    s = simulate(p, Scenario(shocks={"stock": -10}, fx=-10, contribution=100))
    assert s["value"] == 1115 and s["change"] == -160


def test_rebalance_and_concentration_cross_account(c):
    add(c, "open", symbol=A, quantity=200, price=2)
    add(c, "open", account=2, symbol=A, quantity=200, price=2)
    add(c, "deposit", amount=200)
    save_setting(
        c,
        "policy",
        Policy(cap=50, reserve=300, goal=2000, targets={"cash": 40, "etf": 60}).model_dump(),
    )
    p = portfolio(c, d1)
    assert p["goal_pct"] == 50 and p["largest_weight"] == 80
    assert p["allocation"][0]["delta"] == 20 and p["allocation"][1]["gap"] == 200
    assert {r["key"] for r in p["risks"]} == {
        "price:" + A,
        "cap:" + A,
        "reserve",
        "drift:etf",
        "drift:cash",
    }
    with pytest.raises(ValidationError):
        Policy(targets={"cash": "99.999"})


def test_quotes_priority_void_staleness_no_future(c):
    add(c, "open", symbol=A, quantity=10, price=4)
    quote(c, A, 5)
    quote(c, A, 6, manual=False)
    quote(c, A, 7, d2)
    assert portfolio(c, d1)["value"] == 50
    void_mark(c, 1)
    assert portfolio(c, d1)["value"] == 60 and portfolio(c, d2)["value"] == 70
    with pytest.raises(Problem):
        void_mark(c, 2)
    assert portfolio(c, d3 + timedelta(days=7))["gaps"] == {A: "stale"}


def test_idempotency_and_invalid_reversal_roll_back(db):
    from quantagent.ledger import account
    from quantagent.types import Account

    with db.txn(write=True) as conn:
        account(conn, Account(name="A"))
        a = add(conn, "deposit", amount="10.00", ref="a")
        assert a == add(conn, "deposit", amount=10, ref="a")
        add(conn, "withdraw", d3, amount=10)
    with pytest.raises(Problem, match="现金不足"), db.txn(write=True) as conn:
        void_entry(conn, a, "重复")
    with pytest.raises(Problem, match="现金不足"), db.txn(write=True) as conn:
        add(conn, "fee", d2, amount=1)
    with pytest.raises(Problem, match="流水号"), db.txn(write=True) as conn:
        add(conn, "deposit", amount=11, ref="a")
    with db.txn() as conn:
        assert portfolio(conn, d3)["count"] == 2
        with pytest.raises(sqlite3.OperationalError):
            conn.execute("DELETE FROM accounts")


@pytest.mark.parametrize(
    "params",
    [
        dict(kind="sell", symbol=A, price=1, quantity=1),
        dict(kind="withdraw", amount=1),
        dict(kind="open", symbol=B, quantity=1, price=1),
        dict(kind="transfer", amount=1, destination=3),
        dict(kind="transfer", amount=1, destination=2, received=2),
    ],
)
def test_invalid_book(c, params):
    with pytest.raises(Problem):
        add(c, **params)


@pytest.mark.parametrize(
    "data",
    [
        {"amount": -1},
        {"amount": "NaN"},
        {"amount": "0.0001"},
        {"amount": "Infinity"},
        {"amount": 100, "quantity": 2},
        {"amount": 1, "fee": 1},
        {"amount": 0},
        {"amount": 1, "day": today() + timedelta(days=1)},
        {"amount": 1, "day": "20241231"},
    ],
)
def test_invalid_data(data):
    with pytest.raises(ValidationError):
        Entry.model_validate(dict(kind="deposit", account=1, ref="x", day=d1) | data)


def test_xirr_boundary():
    year = d1 + timedelta(days=365)
    assert irr({d1: D(-100), year: D(110)}) == 10
    assert irr({d1: D(-100), year: D(80)}) == -20
    assert irr({d1: D(-100), year: D(100)}) == 0
    assert irr({d1: D(-100), d2: D(2), d3: D(-1), year: D(110)}) is None
    assert irr({d1: D(-100), d2: D(101)}) is None


@given(st.lists(st.integers(min_value=1, max_value=100000), min_size=1, max_size=100))
def test_cash_round_trips(amounts):
    b = Book({1: {"currency": "CNY", "name": "a"}, 2: {"currency": "CNY", "name": "b"}}, {})
    base = dict(id=1, account=1, day="2025-01-01", symbol=None, quantity=None, price=None, fee="0")
    for n in amounts:
        e = base | {"amount": str(D(n) / 100)}
        assert b.apply(e | {"kind": "deposit"}) == D(n) / 100
        assert b.apply(e | {"kind": "transfer", "destination": 2, "received": None}) == 0
        b.apply(e | {"kind": "withdraw", "account": 2})
        assert b.cash[1] == b.cash[2] == 0


def test_stale_fx_on_entry_day_is_not_a_known_cny_cost(c):
    quote(c, "FX.USD", 7, d1)
    add(c, "deposit", d1 + timedelta(days=9), account=3, amount=10)
    quote(c, "FX.USD", 8, d1 + timedelta(days=10))
    p = portfolio(c, d1 + timedelta(days=10))
    assert p["value"] == 80 and p["cash"] == 80
    assert p["flow_gaps"] and p["twr"] is p["pnl"] is p["net"] is None
