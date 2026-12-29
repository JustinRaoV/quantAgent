import pytest

from quantagent.analytics import portfolio
from quantagent.db import Database, Problem
from quantagent.imports import export, import_csv, parse_csv

CSV = """流水号,日期,账户,币种,类型,代码,名称,资产类别,数量,单价,金额,费用,备注
C1,2025-03-02,证券,CNY,入金,,,,,,1500,,测试
T1,2025-03-02,证券,CNY,买入,510300.SH,300基金,ETF,100,4.5,,5,测试
T2,2025-03-03,证券,CNY,卖出,510300.SH,,,50,5,,5,测试
"""


def test_preview_atomic_idempotent_and_backup(db, tmp_path):
    pending = import_csv(db, CSV)
    assert pending["inserted"] == 3 and pending["value"] == 1540
    with db.txn() as c:
        assert c.execute("select count(*) from accounts").fetchone()[0] == 0
    with pytest.raises(Problem, match="变化"):
        import_csv(db, CSV + " ", confirm=pending["token"])
    import_csv(db, CSV, confirm=pending["token"])
    assert import_csv(db, CSV)["skipped"] == 3
    with pytest.raises(Problem, match="流水号"):
        import_csv(db, CSV.replace("4.5", "4.6"))
    prices = "日期,代码,单价\n2025-03-04,510300.SH,4\n"
    pp = import_csv(db, prices, prices=True)
    assert pp["value"] == 1490
    import_csv(db, prices, prices=True, confirm=pp["token"])
    db.backup(tmp_path / "backup" / "invest.sqlite3")
    with pytest.raises(Problem, match="备份已存在"):
        db.backup(tmp_path / "backup" / "invest.sqlite3")
    with Database(tmp_path / "backup").txn() as c:
        assert portfolio(c)["value"] == 1490
        exported = export(c)
    copy = Database(tmp_path / "copy")
    assert import_csv(copy, exported)["value"] == 1540


def test_invalid_batch_has_no_side_effects(db):
    with pytest.raises(Problem, match="超出"):
        import_csv(db, CSV.replace(",50,5,", ",500,5,"))
    with db.txn() as c:
        assert portfolio(c)["count"] == 0
    with pytest.raises(Problem, match="第 3 行"):
        import_csv(db, CSV.replace("ETF", "not valid"))
    with pytest.raises(Problem, match="不符"):
        parse_csv("日期,日期\n1,1")


def test_export_guards_spreadsheet_formulas(db):
    csv = CSV.replace("测试", "=5+1")
    import_csv(db, csv, confirm=import_csv(db, csv)["token"])
    with db.txn() as c:
        assert ",'=5+1" in export(c)
