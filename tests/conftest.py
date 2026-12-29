from pathlib import Path

import pytest

from quantagent.db import Database
from quantagent.ledger import account, instrument
from quantagent.types import Account, Instrument


@pytest.fixture
def db(tmp_path: Path):
    return Database(tmp_path / "qa")


@pytest.fixture
def c(db):
    with db.txn(write=True) as conn:
        account(conn, Account(name="券商"))
        account(conn, Account(name="银行"))
        account(conn, Account(name="外币", currency="USD"))
        instrument(conn, Instrument(symbol="510300.SH", name="沪深 300", category="etf"))
        instrument(
            conn, Instrument(symbol="TEST.US", name="测试", category="stock", currency="USD")
        )
        yield conn
