"""Deterministic ledger for isolated integration tests only."""

from datetime import timedelta
from decimal import Decimal as D

from quantagent.db import Problem, today
from quantagent.jobs import reconcile
from quantagent.ledger import add_entry, instrument, mark, validate
from quantagent.strategy import (
    GOLD,
    Balance,
    Route,
    Statement,
    configure,
    statement,
    strategy,
)
from quantagent.types import Entry, Instrument, Price
from tests.legacy_book import legacy_book


def seed(db):
    with db.txn(write=True) as c:
        if any(
            c.execute("SELECT 1 FROM " + table + " LIMIT 1").fetchone()
            for table in (
                "accounts",
                "entries",
                "instruments",
                "notes",
                "runs",
                "tasks",
                "log",
                "settings",
            )
        ):
            raise Problem("Tests require an empty ledger")
        legacy_book(c)
        end = today()
        start = end - timedelta(days=184)
        cfg = strategy(c)
        broker, bank = (ch.account for ch in cfg.channels)
        cfg.routes.clear()
        cash = {broker: D(75000), bank: D(25000)}
        positions = {broker: [], bank: []}
        for account, amount in cash.items():
            add_entry(
                c,
                Entry(ref=str(account), account=account, kind="deposit", amount=amount, day=start),
                check=False,
            )
        for bucket, code, acc, qty, first, last in [
            ("nasdaq", "TEST-N", broker, 20000, "1.25", "1.532"),
            ("gold", GOLD, bank, 30, "815", "931.21"),
            ("treasury", "TEST-T", broker, 20000, "1.235", "1.114"),
            ("dividend", "TEST-D", broker, 15000, "1.641", "1.62"),
        ]:
            if code != GOLD:
                instrument(c, Instrument(symbol=code, name=code, category="etf"))
            fee = 5 if acc == broker else 0
            cfg.routes.append(
                Route(
                    bucket=bucket,
                    symbol=code,
                    account=acc,
                    lot="0.01" if code == GOLD else 100,
                    fee_bps=2 if fee else 0,
                    min_fee=fee,
                )
            )
            add_entry(
                c,
                Entry(
                    ref=code,
                    account=acc,
                    kind="buy",
                    symbol=code,
                    quantity=qty,
                    day=start,
                    price=first,
                    fee=fee,
                ),
                check=False,
            )
            cash[acc] -= D(first) * qty + fee
            for day, price in ((start, first), (end, last)):
                mark(
                    c,
                    Price(symbol=code, day=day, price=price, source="integration test"),
                    manual=False,
                )
            positions[acc].append(
                Balance(
                    symbol=code,
                    quantity=qty,
                    available=qty,
                    price=last,
                    ask="935.2" if code == GOLD else None,
                )
            )
        add_entry(
            c,
            Entry(
                ref="DIV",
                account=broker,
                kind="dividend",
                day=end - timedelta(days=19),
                symbol="TEST-D",
                amount=342,
            ),
            check=False,
        )
        cash[broker] += 342
        validate(c)
        configure(c, cfg)
        for account, amount in cash.items():
            statement(
                c,
                Statement(
                    account=account,
                    day=end,
                    cash=amount,
                    available_cash=amount,
                    positions=positions[account],
                ),
            )
        reconcile(c)


if __name__ == "__main__":
    import os
    from pathlib import Path

    from quantagent.__main__ import main
    from quantagent.db import Database

    os.umask(0o077)
    folder = Path(os.environ["QUANTAGENT_HOME"])
    if not folder.name.startswith("qa-test-"):
        raise ValueError("Temporary test directory required")
    seed(Database(folder))
    main()
