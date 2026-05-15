"""Spike S1: akshare full-sector bootstrap.

One-shot script to validate the data-layer assumption from the Phase 1 plan:
that we can pull a full CSI sector (~80 symbols) × 5y daily OHLCV via akshare
inside the wall-time budget.

Two execution paths:

* ``--mock`` (default): no network. Generates a deterministic synthetic dataset
  for ~80 fabricated 食品饮料-like symbols and writes the same parquet shape
  the live path would, so the rest of the pipeline (S3/S4) can be developed
  against a real artifact.

* ``--live``: stub. Calls into akshare. Disabled until the user explicitly
  authorizes unmasking (raises NotImplementedError otherwise).

Run (from plan):

    cd services/agent-py && uv run python ../../scripts/spike/s1_akshare_bootstrap.py --mock

Schema (from plan §3.3):
    symbol, date, open, high, low, close, volume, amount, adj_factor
"""

from __future__ import annotations

import argparse
import hashlib
import logging
import sys
import time
from datetime import date, timedelta
from pathlib import Path
from typing import Sequence

import numpy as np
import pandas as pd

logger = logging.getLogger("s1_bootstrap")

# Canonical column order — must match plan §3.3 exactly.
SCHEMA_COLUMNS: list[str] = [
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

# A sprinkling of real 食品饮料 sector tickers to anchor the mock universe.
# The rest are fabricated codes, which is fine — mock mode never touches the
# wire and these are only used as labels in the parquet artifact.
_REAL_SEED_SYMBOLS: list[str] = [
    "600519.SH",  # 贵州茅台
    "000858.SZ",  # 五粮液
    "000568.SZ",  # 泸州老窖
    "600809.SH",  # 山西汾酒
    "603369.SH",  # 今世缘
    "000596.SZ",  # 古井贡酒
    "002304.SZ",  # 洋河股份
    "603288.SH",  # 海天味业
    "600887.SH",  # 伊利股份
    "600872.SH",  # 中炬高新
]

DEFAULT_OUT = "/tmp/spike_quotes.parquet"
DEFAULT_DAYS_PER_SYMBOL = 1250  # ~5y of business days (≥ 1100 trading-day target)
DEFAULT_UNIVERSE_SIZE = 82  # plan: "~80 symbols"


def _stable_hash(s: str) -> int:
    """Process-stable hash of a string.

    CPython's built-in ``hash()`` is randomized per-process by default
    (``PYTHONHASHSEED=random``), which breaks artifact reproducibility across
    invocations. Use SHA-256 truncated to 32 bits so two ``python s1_…`` runs
    produce byte-identical parquet output.
    """
    return int(hashlib.sha256(s.encode("utf-8")).hexdigest()[:8], 16)


# ── Symbol universe ──────────────────────────────────────────────────────────


def generate_mock_universe(size: int = DEFAULT_UNIVERSE_SIZE) -> list[str]:
    """Build a list of mock 食品饮料-style symbols.

    Real anchor tickers come first; the rest are synthesized in deterministic
    sequences across the SH/SZ markets so the universe is reproducible.

    Note: candidate space caps at ~2400 distinct symbols (10 seed + 399 SH +
    998 SZ-000 + 999 SZ-002). Requesting more raises ValueError rather than
    silently truncating — bump the candidate ranges below if you need more.
    """
    if size < len(_REAL_SEED_SYMBOLS):
        return list(_REAL_SEED_SYMBOLS[:size])

    symbols: list[str] = list(_REAL_SEED_SYMBOLS)
    # Synthesize SH 600xxx codes followed by SZ 000xxx then SZ 002xxx until we
    # reach `size`. Skip any that collide with the seed list.
    candidates: list[str] = []
    for i in range(600600, 600999):
        candidates.append(f"{i:06d}.SH")
    for i in range(1, 999):
        candidates.append(f"{i:06d}.SZ")
    for i in range(2000, 2999):
        candidates.append(f"{i:06d}.SZ")

    max_available = len(_REAL_SEED_SYMBOLS) + len(candidates)
    if size > max_available:
        raise ValueError(
            f"requested universe size {size} exceeds available candidate space "
            f"({max_available}); extend the candidate ranges in generate_mock_universe"
        )

    seed_set = set(symbols)
    for sym in candidates:
        if len(symbols) >= size:
            break
        if sym in seed_set:
            continue
        symbols.append(sym)
        seed_set.add(sym)
    return symbols


# ── Mock data generator ──────────────────────────────────────────────────────


def generate_mock_data(
    symbol: str,
    n_days: int = DEFAULT_DAYS_PER_SYMBOL,
    seed: int | None = None,
    end: date | None = None,
) -> pd.DataFrame:
    """Build a deterministic OHLCV DataFrame for one symbol.

    The price walk is a simple geometric random walk seeded by ``seed`` (or by
    a stable hash of ``symbol`` if seed is None). The ``date`` column is
    business-day spaced (``freq="B"``) and stored as ``datetime64[ns]`` so the
    parquet schema matches what the live akshare path will produce.
    """
    if seed is None:
        seed = _stable_hash(symbol) % (2**31 - 1)
    rng = np.random.default_rng(seed)

    end = end or date(2025, 5, 14)
    # Walk backwards `n_days` business days from `end` so 1250 bars ≈ 5 trading
    # years (matches plan §S1 "≥ 1100 trading days" criterion).
    dates = pd.date_range(end=pd.Timestamp(end), periods=n_days, freq="B")

    # Geometric random walk: daily log-returns ~ N(0, 0.02).
    returns = rng.normal(loc=0.0005, scale=0.02, size=n_days)
    base_price = 50.0 + (_stable_hash(symbol) % 200)
    closes = base_price * np.exp(np.cumsum(returns))

    # Build OHLC from close with bounded intraday range.
    intraday = rng.normal(loc=0.0, scale=0.01, size=n_days)
    opens = closes * (1.0 + intraday)
    highs = np.maximum(opens, closes) * (1.0 + np.abs(rng.normal(0.0, 0.005, n_days)))
    lows = np.minimum(opens, closes) * (1.0 - np.abs(rng.normal(0.0, 0.005, n_days)))

    volumes = rng.integers(low=10_000, high=10_000_000, size=n_days)
    amounts = volumes * closes  # rough proxy

    df = pd.DataFrame(
        {
            "symbol": symbol,
            # Store as datetime64[ns] to match the live akshare path; downstream
            # consumers can `.dt.date` if they only want the calendar day.
            "date": dates,
            "open": opens.round(4),
            "high": highs.round(4),
            "low": lows.round(4),
            "close": closes.round(4),
            "volume": volumes.astype("int64"),
            "amount": amounts.round(2),
            "adj_factor": 1.0,
        }
    )
    return df[SCHEMA_COLUMNS]


# ── Live path (stubbed) ──────────────────────────────────────────────────────


def _ak_stock_zh_a_hist(*args, **kwargs):  # pragma: no cover - thin shim
    """Indirection point so tests can patch the akshare call.

    Imports akshare lazily so the mock-mode path doesn't pay the import cost
    (and so test environments without working network don't blow up at module
    import time).
    """
    import akshare as ak

    return ak.stock_zh_a_hist(*args, **kwargs)


def fetch_one_symbol(code: str, market_suffix: str, start: str) -> pd.DataFrame:
    """Live-path: fetch one symbol via akshare and normalize to canonical schema.

    Mirrors the function signature in plan §3.3. Tests patch
    ``_ak_stock_zh_a_hist`` to avoid hitting the network.
    """
    raw = _ak_stock_zh_a_hist(
        symbol=code,
        period="daily",
        start_date=start.replace("-", ""),
        end_date=date.today().strftime("%Y%m%d"),
        adjust="hfq",
    )
    raw = raw.rename(
        columns={
            "日期": "date",
            "开盘": "open",
            "最高": "high",
            "最低": "low",
            "收盘": "close",
            "成交量": "volume",
            "成交额": "amount",
        }
    )
    raw["symbol"] = f"{code}.{market_suffix}"
    raw["adj_factor"] = 1.0  # akshare hfq already applied; placeholder
    # Coerce date column to datetime64[ns] so the schema matches the mock path.
    raw["date"] = pd.to_datetime(raw["date"])
    return raw[SCHEMA_COLUMNS].reset_index(drop=True)


def fetch_sector_live(sector: str, start: str) -> list[pd.DataFrame]:  # pragma: no cover
    """Live-mode entrypoint. Disabled until the user authorizes unmasking."""
    raise NotImplementedError(
        "live path validated by user before unmasking — pass --i-have-authorized-live "
        "and edit fetch_sector_live() to enumerate akshare's stock_board_industry_cons_em"
    )


# ── Parquet writer ───────────────────────────────────────────────────────────


def write_parquet(frames: Sequence[pd.DataFrame], out: Path) -> None:
    """Concatenate per-symbol frames and persist as a single parquet file."""
    if not frames:
        raise ValueError("no frames to write")
    combined = pd.concat(frames, ignore_index=True)
    # Make sure column order matches schema even if a caller drifted.
    combined = combined[SCHEMA_COLUMNS]
    out.parent.mkdir(parents=True, exist_ok=True)
    combined.to_parquet(out, index=False)


# ── Reporting helper ─────────────────────────────────────────────────────────


def summarize(frames: Sequence[pd.DataFrame], wall_time_s: float) -> dict:
    """Build a small dict of pass-criteria stats for the spike report."""
    if not frames:
        return {"symbols": 0, "total_rows": 0, "wall_time_s": wall_time_s}

    bars_per_symbol = pd.Series([len(f) for f in frames])
    n_symbols = len(frames)
    coverage_1100 = (bars_per_symbol >= 1100).mean()
    return {
        "symbols": n_symbols,
        "total_rows": int(bars_per_symbol.sum()),
        "min_bars": int(bars_per_symbol.min()),
        "max_bars": int(bars_per_symbol.max()),
        "median_bars": int(bars_per_symbol.median()),
        "coverage_ge_1100": float(coverage_1100),
        "wall_time_s": round(wall_time_s, 2),
    }


# ── CLI ──────────────────────────────────────────────────────────────────────


def _build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="s1_akshare_bootstrap",
        description="Spike S1: akshare full-sector bootstrap (mock-mode default)",
    )
    mode = p.add_mutually_exclusive_group()
    mode.add_argument(
        "--mock",
        dest="mode",
        action="store_const",
        const="mock",
        help="Use synthetic in-memory data (default)",
    )
    mode.add_argument(
        "--live",
        dest="mode",
        action="store_const",
        const="live",
        help="Hit real akshare (disabled in this spike)",
    )
    p.set_defaults(mode="mock")

    p.add_argument(
        "--out",
        type=str,
        default=DEFAULT_OUT,
        help=f"Output parquet path (default: {DEFAULT_OUT})",
    )
    p.add_argument(
        "--days-per-symbol",
        type=int,
        default=DEFAULT_DAYS_PER_SYMBOL,
        help=f"Bars per symbol in mock mode (default: {DEFAULT_DAYS_PER_SYMBOL})",
    )
    p.add_argument(
        "--universe-size",
        type=int,
        default=DEFAULT_UNIVERSE_SIZE,
        help=f"Number of symbols in the mock universe (default: {DEFAULT_UNIVERSE_SIZE})",
    )
    p.add_argument(
        "--sector",
        type=str,
        default="食品饮料",
        help="Sector label (used for live-mode enumeration; informational in mock)",
    )
    p.add_argument(
        "--start",
        type=str,
        default=(date.today() - timedelta(days=5 * 365)).isoformat(),
        help="Live-mode start date (YYYY-MM-DD); ignored in mock",
    )
    return p


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(name)s %(levelname)s %(message)s",
    )
    args = _build_arg_parser().parse_args(argv)
    out_path = Path(args.out)

    if args.mode == "live":
        # Hard guardrail: do not silently call akshare from the spike script.
        # The Phase 1 plan calls for an explicit user check before live runs.
        fetch_sector_live(args.sector, args.start)
        # If fetch_sector_live ever returns instead of raising, bail.
        return 1

    # ── Mock path ──
    logger.info(
        "mock mode: sector=%s universe_size=%d days=%d out=%s",
        args.sector,
        args.universe_size,
        args.days_per_symbol,
        out_path,
    )
    universe = generate_mock_universe(args.universe_size)
    frames: list[pd.DataFrame] = []
    t0 = time.monotonic()
    for sym in universe:
        df = generate_mock_data(sym, n_days=args.days_per_symbol)
        frames.append(df)
    wall_time = time.monotonic() - t0

    write_parquet(frames, out_path)
    stats = summarize(frames, wall_time)
    logger.info("wrote %s rows=%d symbols=%d", out_path, stats["total_rows"], stats["symbols"])
    logger.info("stats: %s", stats)
    return 0


if __name__ == "__main__":
    sys.exit(main())
