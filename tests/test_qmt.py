"""A local SDK double exercises the read path without a broker, credentials or networking."""

from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest

from quantagent import strategy
from quantagent.db import TZ, Problem
from quantagent.ledger import instrument, journal
from quantagent.statement_reader import parse
from quantagent.types import Instrument
from scripts.qmt_statement import Incomplete, snapshot
from tests.legacy_book import legacy_book


class Terminal:
    def __init__(self):
        owner = {"account_id": "fake-acct-01", "account_type": 2}
        self.owner = SimpleNamespace(**owner)
        self.asset = SimpleNamespace(
            **owner, cash=8280.05, frozen_cash=150, market_value=3500, total_asset=11930.05
        )
        self.rows = [
            SimpleNamespace(**owner, stock_code="599991.SH", volume=2000, can_use_volume=1800),
            SimpleNamespace(**owner, stock_code="600001.SH", volume=200, can_use_volume=0),
        ]
        self.reads = 0
        self.later = None

    def query_stock_asset(self, owner):
        self.reads += 1
        assert owner == self.owner
        return self.later if self.later is not None and self.reads > 1 else self.asset

    def query_stock_positions(self, owner):
        assert owner == self.owner
        return self.rows

    def export(self, alias="信达证券", offset=0):
        return snapshot(self, self.owner, alias, datetime.now(TZ) + timedelta(days=offset))


def test_export_is_a_private_review_only_draft(db):
    with db.txn(write=True) as c:
        legacy_book(c)
        config = strategy.strategy(c)
        instrument(c, Instrument(symbol="599991.SH", name="演练", category="etf"))
        config.routes.append(strategy.Route(account=1, bucket="nasdaq", symbol="599991.SH"))
        strategy.configure(c, config)
        raw = Terminal().export()
        assert "fake-acct-01" not in raw and "600001" not in raw
        result = parse(c, 1, raw)
        assert result["cash"] == "8430.05"
        assert result["available_cash"] == "8280.05"
        assert result["positions"] == {"599991.SH": {"quantity": "2000", "available": "1800"}}
        assert result["source"] == "xtquant" and "交易日" in result["warnings"][0]
        with pytest.raises(Problem, match="别名"):
            parse(c, 1, Terminal().export(alias="第二券商"))
        with pytest.raises(Problem, match="今日"):
            parse(c, 1, Terminal().export(offset=-1))
        with pytest.raises(Problem, match="别名"):
            parse(c, 2, raw)
        assert not journal(c)


@pytest.mark.parametrize(
    "issue", ["empty", "missing", "other", "repeat", "quantity", "funds", "movement", "alias"]
)
def test_invalid_reports_fail_closed(issue):
    t = Terminal()
    if issue == "empty":
        t.rows = []
    elif issue == "missing":
        t.rows = None
    elif issue == "other":
        t.rows[0].account_id = "other"
    elif issue == "repeat":
        t.rows.append(t.rows[0])
    elif issue == "quantity":
        t.rows[0].can_use_volume = 9999
    elif issue == "funds":
        t.asset.market_value += 1
    elif issue == "movement":
        t.later = SimpleNamespace(**(vars(t.asset) | {"cash": 8280}))
    with pytest.raises(Incomplete):
        t.export("券商123456" if issue == "alias" else "测试证券")
