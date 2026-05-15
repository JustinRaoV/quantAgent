"""Tests for spike S1: akshare full-sector bootstrap script.

The S1 spike script lives at <repo>/scripts/spike/s1_akshare_bootstrap.py and is
exercised in mock mode (no network) by these tests. The mock path must still
exercise the full pipeline: symbol enumeration -> per-symbol fetch -> normalize
-> parquet write.

Schema target (from plan §3.3):
    symbol, date, open, high, low, close, volume, amount, adj_factor
"""

from __future__ import annotations

import hashlib
import importlib.util
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pandas as pd
import pytest

# ── Locate the spike script and import it as a module ────────────────────────
REPO_ROOT = Path(__file__).resolve().parents[4]
SPIKE_SCRIPT = REPO_ROOT / "scripts" / "spike" / "s1_akshare_bootstrap.py"


def _load_spike_module():
    """Load scripts/spike/s1_akshare_bootstrap.py as `s1_bootstrap`."""
    assert SPIKE_SCRIPT.exists(), f"missing spike script at {SPIKE_SCRIPT}"
    spec = importlib.util.spec_from_file_location("s1_bootstrap", SPIKE_SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules["s1_bootstrap"] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def s1():
    return _load_spike_module()


EXPECTED_COLUMNS = [
    "symbol",
    "date",
    "open",
    "high",
    "low",
    "close",
    "volume",
    "amount",
    "adj_factor",
]


# ── Tests ────────────────────────────────────────────────────────────────────


def test_mock_universe_has_at_least_80_unique_symbols(s1):
    """Mock symbol generator must yield >= 80 unique tickers (sector size)."""
    symbols = s1.generate_mock_universe()
    assert len(symbols) >= 80
    assert len(set(symbols)) == len(symbols), "symbols must be unique"
    # All symbols look like CODE.MARKET
    for sym in symbols:
        assert "." in sym, f"symbol {sym!r} missing market suffix"
        code, mkt = sym.split(".")
        assert code.isdigit() and len(code) == 6, f"bad code in {sym!r}"
        assert mkt in {"SH", "SZ"}, f"bad market in {sym!r}"


def test_generate_mock_data_returns_target_schema(s1):
    """Per-symbol mock fetch returns DataFrame with the canonical 9 columns."""
    df = s1.generate_mock_data("600519.SH", n_days=1100, seed=42)
    assert list(df.columns) == EXPECTED_COLUMNS
    assert len(df) == 1100
    assert (df["symbol"] == "600519.SH").all()
    # Sanity: high >= max(open, close), low <= min(open, close)
    assert (df["high"] >= df[["open", "close"]].max(axis=1)).all()
    assert (df["low"] <= df[["open", "close"]].min(axis=1)).all()
    # adj_factor placeholder per plan
    assert (df["adj_factor"] == 1.0).all()


def test_generate_mock_data_is_deterministic(s1):
    """Seeded mock generator must be reproducible across calls."""
    df1 = s1.generate_mock_data("600519.SH", n_days=20, seed=7)
    df2 = s1.generate_mock_data("600519.SH", n_days=20, seed=7)
    pd.testing.assert_frame_equal(df1, df2)


def test_generate_mock_data_date_is_datetime64(s1):
    """Date column must be datetime64[ns] (kind 'M'), not object/date.

    Live akshare returns datetime64-coercible strings; if the mock path keeps
    raw `datetime.date` objects, the parquet schema will diverge between mock
    and live and Stage-3 downstream code will hit dtype-mismatch surprises.
    """
    df = s1.generate_mock_data("600519.SH", n_days=10, seed=42)
    assert df["date"].dtype.kind == "M", f"date dtype is {df['date'].dtype}, want datetime64"


def test_generate_mock_data_uses_business_days(s1):
    """Mock generator must space dates as business days, not calendar days.

    1250 calendar days != 5 trading years; 1250 business days does. The plan's
    "≥ 1100 trading days" pass criterion only makes sense with freq='B'.
    """
    df = s1.generate_mock_data("600519.SH", n_days=10, seed=42)
    # Business-day spacing means no Saturdays/Sundays in the result.
    weekdays = df["date"].dt.weekday
    assert (weekdays < 5).all(), f"got weekend dates: {df['date'][weekdays >= 5].tolist()}"


def test_generate_mock_data_default_seed_is_stable_across_processes(s1, tmp_path):
    """When seed=None, the synthetic dataset must be reproducible across separate
    Python processes — i.e. NOT keyed off CPython's randomized hash().
    """
    # Two separate subprocess runs of the script with the same args must
    # produce a byte-identical parquet artifact.
    out1 = tmp_path / "run1.parquet"
    out2 = tmp_path / "run2.parquet"
    common_args = [
        sys.executable,
        str(SPIKE_SCRIPT),
        "--mock",
        "--days-per-symbol",
        "20",
        "--universe-size",
        "12",
    ]
    subprocess.run(common_args + ["--out", str(out1)], check=True)
    subprocess.run(common_args + ["--out", str(out2)], check=True)
    h1 = hashlib.sha256(out1.read_bytes()).hexdigest()
    h2 = hashlib.sha256(out2.read_bytes()).hexdigest()
    assert h1 == h2, f"parquet differs across processes: {h1} vs {h2}"


def test_generate_mock_universe_raises_on_overflow(s1):
    """Requesting more symbols than the candidate space supports must raise,
    not silently truncate.
    """
    with pytest.raises(ValueError, match="exceeds available candidate space"):
        s1.generate_mock_universe(size=10_000)


def test_fetch_one_symbol_live_path_normalizes_akshare_columns(s1):
    """Live path: when akshare returns Chinese-named cols, fetch_one_symbol
    must rename them to the canonical schema.
    """
    fake = pd.DataFrame(
        {
            "日期": ["2024-01-02", "2024-01-03"],
            "开盘": [100.0, 103.0],
            "最高": [105.0, 106.0],
            "最低": [99.0, 102.0],
            "收盘": [103.0, 104.0],
            "成交量": [1000, 1100],
            "成交额": [103000.0, 114400.0],
        }
    )
    with patch.object(s1, "_ak_stock_zh_a_hist", return_value=fake):
        df = s1.fetch_one_symbol("600519", "SH", start="2024-01-01")
    assert list(df.columns) == EXPECTED_COLUMNS
    assert df.iloc[0]["symbol"] == "600519.SH"
    assert df.iloc[0]["open"] == 100.0
    assert (df["adj_factor"] == 1.0).all()
    assert len(df) == 2
    # Live path must also produce datetime64[ns] dates (kind 'M').
    assert df["date"].dtype.kind == "M", f"live-path date dtype is {df['date'].dtype}"


def test_main_mock_writes_parquet_with_target_schema(s1, tmp_path):
    """End-to-end: --mock run writes a parquet at the configured path
    with the expected columns and >= 80 distinct symbols.
    """
    out = tmp_path / "spike_quotes.parquet"
    # Use a small per-symbol bar count to keep the test fast.
    rc = s1.main(
        [
            "--mock",
            "--out",
            str(out),
            "--days-per-symbol",
            "30",
        ]
    )
    assert rc == 0
    assert out.exists(), "parquet file should be written"

    df = pd.read_parquet(out)
    assert list(df.columns) == EXPECTED_COLUMNS
    n_symbols = df["symbol"].nunique()
    assert n_symbols >= 80, f"expected >=80 distinct symbols, got {n_symbols}"
    # Every symbol got the requested number of bars
    bars = df.groupby("symbol").size()
    assert (bars == 30).all(), f"uneven bar counts: {bars.describe()}"


def test_live_mode_is_not_silently_executed(s1):
    """--live without explicit confirmation flag must NOT call akshare.

    In mock-mode-only territory we want a hard guardrail: the live path must
    raise NotImplementedError or fail loudly until user authorizes unmasking.
    """
    with pytest.raises((NotImplementedError, SystemExit)):
        s1.main(["--live", "--out", "/tmp/should_not_exist.parquet"])
