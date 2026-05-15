"""Tests for spike S2: akshare news quality script.

The S2 spike script lives at <repo>/scripts/spike/s2_akshare_news.py and is
exercised in mock mode (no network) by these tests. The mock path synthesizes
news items with a known per-category mix so the classification + breakdown
logic can be validated structurally; the live "≥ 60% material" pass criterion
from the plan is DEFERRED until live mode is unmasked.

Schema target (from plan §3.5 news table):
    news_id, symbol, title, abstract, publish_ts, source, url, category
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pandas as pd
import pytest

# ── Locate the spike script and import it as a module ────────────────────────
REPO_ROOT = Path(__file__).resolve().parents[4]
SPIKE_SCRIPT = REPO_ROOT / "scripts" / "spike" / "s2_akshare_news.py"


def _load_spike_module():
    """Load scripts/spike/s2_akshare_news.py as `s2_news`."""
    assert SPIKE_SCRIPT.exists(), f"missing spike script at {SPIKE_SCRIPT}"
    spec = importlib.util.spec_from_file_location("s2_news", SPIKE_SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules["s2_news"] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def s2():
    return _load_spike_module()


EXPECTED_COLUMNS = [
    "news_id",
    "symbol",
    "title",
    "abstract",
    "publish_ts",
    "source",
    "url",
    "category",
]

WATCHLIST = [
    "600519.SH",
    "000001.SZ",
    "000858.SZ",
    "300750.SZ",
    "600036.SH",
    "601318.SH",
    "000725.SZ",
    "002594.SZ",
    "600276.SH",
    "300059.SZ",
]

ALL_CATEGORIES = {"earnings", "mgmt_change", "policy", "fluff", "macro"}
MATERIAL_CATEGORIES = ALL_CATEGORIES - {"fluff"}


# ── Tests ────────────────────────────────────────────────────────────────────


def test_watchlist_constant_matches_plan(s2):
    """Spike script must hard-code the 10 watchlist symbols from the plan."""
    assert sorted(s2.WATCHLIST) == sorted(WATCHLIST)
    assert len(s2.WATCHLIST) == 10


def test_generate_mock_news_returns_target_schema(s2):
    """Mock generator returns DataFrame with the canonical 8 columns."""
    df = s2.generate_mock_news(WATCHLIST, days=60, material_ratio=0.65, seed=42)
    assert list(df.columns) == EXPECTED_COLUMNS
    assert df["symbol"].isin(WATCHLIST).all()
    # Every symbol in the watchlist should appear at least once.
    assert set(df["symbol"].unique()) == set(WATCHLIST)
    # publish_ts must be datetime64[ns] (kind 'M') so parquet/Stage-3 alignment
    # is unambiguous.
    assert df["publish_ts"].dtype.kind == "M", (
        f"publish_ts dtype is {df['publish_ts'].dtype}, want datetime64"
    )
    # category values come from the plan's 5-bucket taxonomy.
    assert set(df["category"].unique()).issubset(ALL_CATEGORIES)


def test_generate_mock_news_item_count_per_symbol(s2):
    """Per the spec each symbol gets ~5-15 items uniformly distributed."""
    df = s2.generate_mock_news(WATCHLIST, days=60, material_ratio=0.65, seed=42)
    counts = df.groupby("symbol").size()
    assert (counts >= 5).all(), f"some symbols have <5 items: {counts.to_dict()}"
    assert (counts <= 15).all(), f"some symbols have >15 items: {counts.to_dict()}"


def test_generate_mock_news_publish_ts_within_window(s2):
    """publish_ts values must fall within the requested past `days` window."""
    days = 60
    df = s2.generate_mock_news(WATCHLIST, days=days, material_ratio=0.65, seed=42)
    span = df["publish_ts"].max() - df["publish_ts"].min()
    # Allow the full 60-day span inclusive.
    assert span <= pd.Timedelta(days=days), f"news span {span} exceeds {days}d window"


def test_generate_mock_news_material_ratio_is_approximate(s2):
    """material_ratio=0.65 should produce ~65% material items (±5pp)."""
    df = s2.generate_mock_news(
        WATCHLIST, days=60, material_ratio=0.65, seed=42
    )
    is_material = df["category"].isin(MATERIAL_CATEGORIES)
    actual = is_material.mean()
    assert 0.60 <= actual <= 0.70, f"material ratio {actual:.3f} outside ±5pp of 0.65"


def test_generate_mock_news_news_id_is_dedup_safe(s2):
    """news_id must be unique per item — the dedup hash key for sync_news."""
    df = s2.generate_mock_news(WATCHLIST, days=60, material_ratio=0.65, seed=42)
    assert df["news_id"].is_unique, "news_id collisions would break dedup in Stage-3"


def test_news_id_dedup_contract(s2):
    """Lock the dedup hash contract: identical (title, url, publish_ts) → same
    news_id; any field differing → different news_id.

    Stage-3 ``sync_news`` keys dedup on this exact tuple via ``_news_id``, so
    the hash function's behavior is part of the public contract — a future
    refactor that changes the input set or hashing scheme would silently
    re-ingest "duplicate" rows.
    """
    ts = pd.Timestamp("2026-05-14T09:30:00")

    # Same (title, url, publish_ts) → same id (idempotent)
    id_a = s2._news_id("T", "U", ts)
    id_b = s2._news_id("T", "U", ts)
    assert id_a == id_b, "identical inputs must produce identical news_id"

    # Differing title (same url + ts) → different id
    id_diff_title = s2._news_id("T2", "U", ts)
    assert id_a != id_diff_title, "differing title must change news_id"

    # Differing publish_ts (same title + url) → different id
    ts2 = pd.Timestamp("2026-05-14T09:30:01")
    id_diff_ts = s2._news_id("T", "U", ts2)
    assert id_a != id_diff_ts, "differing publish_ts must change news_id"


def test_generate_mock_news_is_deterministic(s2):
    """Seeded mock generator must be reproducible across calls."""
    df1 = s2.generate_mock_news(WATCHLIST, days=30, material_ratio=0.65, seed=7)
    df2 = s2.generate_mock_news(WATCHLIST, days=30, material_ratio=0.65, seed=7)
    pd.testing.assert_frame_equal(df1, df2)


def test_generate_mock_news_default_seed_stable_across_processes(s2, tmp_path):
    """When seed=None, two subprocess runs must produce byte-identical output.

    Same regression S1 had: don't key off CPython's randomized hash().
    """
    out1 = tmp_path / "run1.json"
    out2 = tmp_path / "run2.json"
    common_args = [
        sys.executable,
        str(SPIKE_SCRIPT),
        "--mock",
        "--days",
        "30",
    ]
    subprocess.run(common_args + ["--out", str(out1)], check=True)
    subprocess.run(common_args + ["--out", str(out2)], check=True)
    h1 = hashlib.sha256(out1.read_bytes()).hexdigest()
    h2 = hashlib.sha256(out2.read_bytes()).hexdigest()
    assert h1 == h2, f"output differs across processes: {h1} vs {h2}"


def test_generate_mock_news_invalid_material_ratio_raises(s2):
    """material_ratio outside [0,1] is an impossible input — raise loudly."""
    with pytest.raises(ValueError, match="material_ratio"):
        s2.generate_mock_news(WATCHLIST, days=60, material_ratio=1.5, seed=1)
    with pytest.raises(ValueError, match="material_ratio"):
        s2.generate_mock_news(WATCHLIST, days=60, material_ratio=-0.1, seed=1)


def test_generate_mock_news_zero_days_raises(s2):
    """days <= 0 produces no usable window — raise rather than silently empty."""
    with pytest.raises(ValueError, match="days"):
        s2.generate_mock_news(WATCHLIST, days=0, material_ratio=0.65, seed=1)


def test_classify_buckets_categories(s2):
    """`classify` returns per-category counts and a material/total summary.

    In mock mode the classifier is just a groupby on the `category` column —
    documented as such. The schema of the return value is what matters for
    Stage-3 reuse.
    """
    df = s2.generate_mock_news(WATCHLIST, days=60, material_ratio=0.65, seed=42)
    breakdown = s2.classify(df)
    # Top-level required keys
    assert "by_category" in breakdown
    assert "material" in breakdown
    assert "total" in breakdown
    # Per-category counts cover every observed category.
    cat_counts = breakdown["by_category"]
    assert set(cat_counts.keys()) == set(df["category"].unique())
    assert sum(cat_counts.values()) == len(df)
    # Material count matches the non-fluff sum.
    expected_material = int(df["category"].isin(MATERIAL_CATEGORIES).sum())
    assert breakdown["material"] == expected_material
    assert breakdown["total"] == len(df)
    # material_ratio is a float in [0, 1].
    assert 0.0 <= breakdown["material_ratio"] <= 1.0


def test_classify_handles_empty_input(s2):
    """Empty DataFrame must return zeros, not error."""
    empty = pd.DataFrame(columns=EXPECTED_COLUMNS)
    breakdown = s2.classify(empty)
    assert breakdown["total"] == 0
    assert breakdown["material"] == 0
    assert breakdown["material_ratio"] == 0.0
    assert breakdown["by_category"] == {}


def test_main_mock_writes_json_with_target_schema(s2, tmp_path):
    """End-to-end: --mock run writes a JSON artifact with expected fields."""
    out = tmp_path / "spike_news.json"
    rc = s2.main(["--mock", "--out", str(out), "--days", "30"])
    assert rc == 0
    assert out.exists(), "JSON file should be written"

    with out.open() as f:
        payload = json.load(f)
    # The artifact must carry both the items and the breakdown so the spike
    # report can quote numbers directly.
    assert "items" in payload
    assert "breakdown" in payload
    assert len(payload["items"]) > 0
    # Each item carries the canonical schema.
    for item in payload["items"][:5]:
        assert set(item.keys()) >= set(EXPECTED_COLUMNS)


def test_live_mode_is_not_silently_executed(s2):
    """--live must NOT silently call akshare — guardrail per S1 pattern."""
    with pytest.raises((NotImplementedError, SystemExit)):
        s2.main(["--live", "--out", "/tmp/should_not_exist_s2.json"])


def test_fetch_one_symbol_live_path_normalizes_akshare_columns(s2):
    """Live path: when akshare returns Chinese-named cols, fetch_news_one_symbol
    must rename them to the canonical schema. Tests the rename logic without
    hitting the network (akshare call is patched).
    """
    fake = pd.DataFrame(
        {
            "关键词": ["600519", "600519"],
            "新闻标题": ["Q1 earnings beat", "新厂房落成"],
            "新闻内容": ["EPS 6.3 vs 5.8 est", "扩产能 30%"],
            "发布时间": ["2024-04-29 09:30:00", "2024-05-02 15:00:00"],
            "文章来源": ["东方财富", "新华社"],
            "新闻链接": ["http://e.com/a", "http://e.com/b"],
        }
    )
    with patch.object(s2, "_ak_stock_news_em", return_value=fake):
        df = s2.fetch_news_one_symbol("600519", "SH")
    assert set(df.columns) >= set(EXPECTED_COLUMNS)
    assert (df["symbol"] == "600519.SH").all()
    assert df["publish_ts"].dtype.kind == "M", (
        f"live-path publish_ts dtype is {df['publish_ts'].dtype}"
    )
    # news_id must be a hash of (title, url, publish_ts) — same value for
    # same content, so we can recompute and compare.
    assert df["news_id"].is_unique
