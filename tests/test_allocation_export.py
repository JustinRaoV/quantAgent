"""The standalone reader stays offline and only exports the public study."""

import csv
import json
import re
import zipfile
from pathlib import Path

import pytest

from quantagent.db import Problem
from scripts import export_allocation_study as reader


def test_downloadable_page_has_strict_network_policy_and_no_unescaped_html():
    payload = {"name": "</sCrIpt><script>unexpected()</script>&", "价格": 3}
    page = reader.page(payload, ".a{}", "const loaded = true")
    assert "default-src 'none'" in page and "form-action 'none'" in page
    assert page.lower().count("</script>") == 2
    match = re.search('id="study">(.+?)</script>', page)
    assert match and json.loads(match[1]) == payload
    assert "<" not in match[1] and "&" not in match[1]


def test_csv_quotes_strings_without_changing_real_negatives(tmp_path):
    reader.table(
        tmp_path, "risk.csv", ["代码", "来源", "损失"], [["=2", " \t+1", -20.21], ["x", "a,\nb", 0]]
    )
    with (tmp_path / "risk.csv").open(encoding="utf-8-sig", newline="") as fp:
        rows = list(csv.reader(fp))
    assert rows[1] == ["'=2", "' \t+1", "-20.21"]
    assert rows[2] == ["x", "a,\nb", "0"]
    with pytest.raises(Problem, match="字段数"):
        reader.table(tmp_path, "bad.csv", ["x"], [[1, 2]])


@pytest.mark.parametrize(
    "code", ["fetch('external')", "const s='</SCriPT>'", "window.sessionStorage"]
)
def test_reader_build_fails_closed_on_session_or_api_imports(tmp_path, monkeypatch, code):
    monkeypatch.setattr(reader.subprocess, "run", lambda *a, **k: None)
    (tmp_path / "offline.js").write_text(code)
    (tmp_path / "offline.css").write_text("body{}")
    with pytest.raises(Problem):
        reader.compile_assets(tmp_path)


def test_atomic_export_is_reproducible_and_never_overwrites(tmp_path, monkeypatch):
    def table(dest, data):
        reader.table(dest, "test.csv", ["x"], [[1]])

    monkeypatch.setattr(reader, "compile_assets", lambda _: ("body{}", "true"))
    monkeypatch.setattr(reader, "tables", table)
    sample = {"sample": 31}
    a, b = tmp_path / "one", tmp_path / "two"
    for dest in (a, b):
        reader.export(dest, sample)
        assert (dest / "protocol.json").read_bytes() == reader.RAW
        assert json.loads((dest / "allocation.json").read_bytes()) == sample
        for entry in (dest / "SHA256SUMS").read_text().splitlines():
            digest, name = entry.split("  ")
            assert digest == reader.digest(dest / name)
        with zipfile.ZipFile(dest / "QuantAgent-allocation.zip") as archive:
            assert archive.testzip() is None
            assert set(archive.namelist()) == {
                "README.md",
                "SHA256SUMS",
                "allocation.json",
                "test.csv",
                "protocol.json",
                "index.html",
                "verify.py",
            }
            assert all(archive.read(n) == (dest / n).read_bytes() for n in archive.namelist())
    assert reader.digest(a / "QuantAgent-allocation.zip") == reader.digest(
        b / "QuantAgent-allocation.zip"
    )
    with pytest.raises(Problem, match="尚不存在"):
        reader.export(a, {})
    assert json.loads((a / "allocation.json").read_text()) == sample
    link = tmp_path / "link"
    link.symlink_to(Path(tmp_path / "not-there"))
    with pytest.raises(Problem):
        reader.export(link, sample)


def test_independent_verifier_rejects_duplicate_windows_nan_and_unfunded_selections(tmp_path):
    from scripts import check_allocation_tables as check

    with pytest.raises(ValueError):
        check.same("nan", 100000, "wrong amount")
    reader.table(
        tmp_path,
        "first_year.csv",
        ["方案", "首日", "末日", "低于本金最大金额元", "首年最低收盘余额元"],
        (["a", "2021-01-04", "2021-12-30", 0, 100000] for _ in range(6900)),
    )
    with pytest.raises(ValueError, match="起投月份"):
        check.rolling(tmp_path, {"a"})
    reader.table(tmp_path, "summary.csv", ["方案", "区间"], (["a", "late"] for _ in range(345)))
    with pytest.raises(ValueError, match="重复的方案"):
        check.paths(tmp_path)
