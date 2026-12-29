"""Exercise upgrades of an existing two-account book, never used at startup."""

import os
from pathlib import Path

from quantagent.db import Database, setting
from quantagent.ledger import account, instrument
from quantagent.strategy import GOLD, Channel, Route, Strategy, configure
from quantagent.types import Account, Instrument


def legacy_book(c):
    """Reproduce the initial, empty two-account book from earlier releases."""
    if setting(c, "strategy") is not None or c.execute("SELECT 1 FROM accounts").fetchone():
        return
    brokerage = account(c, Account(name="信达证券"))
    bank = account(c, Account(name="京东黄金 · 兴业银行"))
    instrument(c, Instrument(symbol=GOLD, name="兴业银行积存金", category="gold"))
    configure(
        c,
        Strategy(
            channels=[
                Channel(account=brokerage, provider="cinda"),
                Channel(account=bank, provider="cib"),
            ],
            routes=[Route(bucket="gold", account=bank, symbol=GOLD)],
        ),
    )


if __name__ == "__main__":
    from quantagent.__main__ import main

    os.umask(0o077)
    folder = Path(os.environ["QUANTAGENT_HOME"])
    if not folder.name.startswith("qa-test-") or (folder / "invest.sqlite3").exists():
        raise ValueError("Empty temporary test directory required")
    with Database(folder).txn(write=True) as c:
        legacy_book(c)
    main()
