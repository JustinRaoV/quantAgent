"""Spike S2: akshare news quality.

One-shot script to validate the data-layer assumption from the Phase 1 plan:
that we can pull per-ticker news via akshare with a usable signal-to-noise
ratio (≥ 60% material events) for the 10-symbol watchlist.

Two execution paths:

* ``--mock`` (default): no network. Synthesizes a deterministic news dataset
  for the 10 watchlist tickers × last 60 days with a controllable material
  ratio. Writes the same JSON shape the live path will produce so Stage-3
  (`sync_news`) can be developed against a real artifact.

* ``--live``: stub. Calls into akshare's ``stock_news_em``. Disabled until the
  user explicitly authorizes unmasking (raises NotImplementedError otherwise).

Run (from plan):

    cd services/agent-py && uv run python ../../scripts/spike/s2_akshare_news.py --mock

Schema (from plan §3.5 ``news`` table):
    news_id, symbol, title, abstract, publish_ts, source, url, category

CLASSIFIER NOTE
---------------
In mock mode "classification" is a no-op groupby on the synthetic ``category``
column: each item is *manufactured* with a known label, so binning by that
label is tautologically correct. The structural validation we get from this
run is:
  - the classifier's input/output shape (DataFrame in, breakdown dict out)
  - the per-category counting + material/total ratio arithmetic
  - the JSON artifact shape Stage-3 will read

The plan's "≥ 60% material" pass criterion requires real akshare news and a
human-in-the-loop hand-classification of ~50 random items. That work is
DEFERRED to the live spike run.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd

logger = logging.getLogger("s2_news")

# Canonical column order — must match plan §3.5 `news` table exactly.
SCHEMA_COLUMNS: list[str] = [
    "news_id",
    "symbol",
    "title",
    "abstract",
    "publish_ts",
    "source",
    "url",
    "category",
]

# 10 watchlist tickers, verbatim from plan §S2.
WATCHLIST: list[str] = [
    "600519.SH",  # 贵州茅台
    "000001.SZ",  # 平安银行
    "000858.SZ",  # 五粮液
    "300750.SZ",  # 宁德时代
    "600036.SH",  # 招商银行
    "601318.SH",  # 中国平安
    "000725.SZ",  # 京东方A
    "002594.SZ",  # 比亚迪
    "600276.SH",  # 恒瑞医药
    "300059.SZ",  # 东方财富
]

# 5-bucket category taxonomy from plan §S2. "fluff" is the only non-material
# bucket — earnings/mgmt_change/policy/macro all count as material events.
CATEGORIES: list[str] = ["earnings", "mgmt_change", "policy", "fluff", "macro"]
MATERIAL_CATEGORIES: set[str] = {"earnings", "mgmt_change", "policy", "macro"}

# Per-category title/abstract fragments used to synthesize realistic-looking
# rows in mock mode. Kept tiny — this is for structural validation, not
# realism benchmarking.
_CATEGORY_TEMPLATES: dict[str, list[tuple[str, str]]] = {
    "earnings": [
        ("Q{q} earnings beat consensus", "Reported EPS exceeded analyst estimates by {pct}%."),
        ("公司发布{q}季度财报", "营收同比增长 {pct}%，净利润超预期。"),
        ("Profit warning issued for FY", "Management guides full-year profit {pct}% below prior view."),
    ],
    "mgmt_change": [
        ("CEO steps down effective immediately", "Board names interim leader; search firm engaged."),
        ("CFO 离职", "公司公告称财务总监因个人原因辞职，由副总代理。"),
        ("Independent director resigns", "Cites disagreement with strategic direction."),
    ],
    "policy": [
        ("Regulator opens investigation", "CSRC announces probe into disclosure practices."),
        ("行业新规出台", "监管机构发布新规，影响公司主营业务。"),
        ("Tariff change impacts segment", "MOFCOM revises duty schedule on key inputs."),
    ],
    "fluff": [
        ("Company hosts community event", "Volunteers planted trees at local park."),
        ("员工参加马拉松", "公司组织员工参加城市马拉松，传递企业文化。"),
        ("Office relocation announced", "New HQ to feature wellness amenities."),
        ("CEO spotted at industry gala", "Networking with peers at annual conference."),
    ],
    "macro": [
        ("PBOC adjusts MLF rate", "100bps cut signals broader easing cycle."),
        ("CPI 数据公布", "CPI 同比上涨 {pct}%，符合市场预期。"),
        ("USD/CNY breaches key level", "Currency move pressures exporter margins."),
    ],
}


def _stable_hash(s: str) -> int:
    """Process-stable hash of a string.

    CPython's built-in ``hash()`` is randomized per-process (PYTHONHASHSEED),
    which would break artifact reproducibility across invocations. We mirror
    the S1 pattern (truncated SHA-256) so two ``python s2_…`` runs produce
    byte-identical JSON output.
    """
    return int(hashlib.sha256(s.encode("utf-8")).hexdigest()[:8], 16)


def _news_id(title: str, url: str, publish_ts: pd.Timestamp) -> str:
    """Stable dedup hash of (title, url, publish_ts).

    Stage-3 ``sync_news`` (plan §3.5) keys dedup on this exact tuple, so the
    spike artifact uses the same construction. We hash to a 16-char hex prefix
    of SHA-256 so the ID fits the typical SQL VARCHAR/CHAR(16) sizing.
    """
    iso = publish_ts.isoformat() if isinstance(publish_ts, pd.Timestamp) else str(publish_ts)
    payload = f"{title}|{url}|{iso}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()[:16]


# ── Mock data generator ──────────────────────────────────────────────────────


def generate_mock_news(
    symbols: list[str],
    days: int,
    material_ratio: float,
    seed: int | None = None,
) -> pd.DataFrame:
    """Synthesize news items per symbol over `days` past calendar days.

    Categories drawn from {earnings, mgmt_change, policy, fluff, macro}.
    'fluff' is non-material by definition; the others are material. Total
    items per symbol: ~5-15 uniformly distributed.

    Determinism: when ``seed`` is None we derive a stable seed from a fixed
    salt + sorted symbol list via ``_stable_hash`` so cross-process runs of
    the script produce byte-identical output.
    """
    if not 0.0 <= material_ratio <= 1.0:
        raise ValueError(
            f"material_ratio must be in [0, 1]; got {material_ratio!r}"
        )
    if days <= 0:
        raise ValueError(f"days must be > 0; got {days!r}")
    if not symbols:
        raise ValueError("symbols list must be non-empty")

    if seed is None:
        # Salt with a constant + symbol list so two invocations with identical
        # args land on the same RNG state.
        seed = _stable_hash("s2_news::" + "|".join(sorted(symbols))) % (2**31 - 1)
    rng = np.random.default_rng(seed)

    # Anchor the window at a fixed end date so artifact bytes don't drift over
    # wall time (same trick as S1).
    end_dt = datetime(2026, 5, 14, tzinfo=timezone.utc)
    window_start = end_dt - timedelta(days=days)

    rows: list[dict] = []
    for sym in symbols:
        n_items = int(rng.integers(low=5, high=16))  # uniform in [5, 15]
        for _ in range(n_items):
            # Pick category: fluff with prob (1 - material_ratio); the four
            # material categories share the remaining mass equally.
            is_material = rng.random() < material_ratio
            if is_material:
                cat = str(rng.choice(["earnings", "mgmt_change", "policy", "macro"]))
            else:
                cat = "fluff"

            template_pool = _CATEGORY_TEMPLATES[cat]
            template_idx = int(rng.integers(low=0, high=len(template_pool)))
            t_title, t_abstract = template_pool[template_idx]
            quarter = int(rng.integers(low=1, high=5))
            pct = round(float(rng.uniform(1.0, 25.0)), 1)
            title = t_title.format(q=quarter, pct=pct)
            abstract = t_abstract.format(q=quarter, pct=pct)

            offset_seconds = int(rng.integers(low=0, high=days * 24 * 3600))
            publish_ts = pd.Timestamp(
                window_start + timedelta(seconds=offset_seconds)
            ).tz_localize(None)

            source = str(
                rng.choice(["东方财富", "新华社", "Reuters", "Bloomberg", "财联社"])
            )
            url_slug = _stable_hash(f"{sym}|{title}|{publish_ts.isoformat()}")
            url = f"https://example.com/news/{url_slug:08x}"
            nid = _news_id(title, url, publish_ts)

            rows.append(
                {
                    "news_id": nid,
                    "symbol": sym,
                    "title": title,
                    "abstract": abstract,
                    "publish_ts": publish_ts,
                    "source": source,
                    "url": url,
                    "category": cat,
                }
            )

    df = pd.DataFrame(rows, columns=SCHEMA_COLUMNS)
    # Coerce publish_ts to datetime64[ns] (kind 'M') — same dtype contract as
    # the live akshare path produces after pd.to_datetime.
    df["publish_ts"] = pd.to_datetime(df["publish_ts"])
    # Stable row order: sort by (symbol, publish_ts, news_id) so artifact bytes
    # don't depend on dict iteration order.
    df = df.sort_values(["symbol", "publish_ts", "news_id"]).reset_index(drop=True)
    return df


# ── Classifier ───────────────────────────────────────────────────────────────


def classify(news_df: pd.DataFrame) -> dict:
    """Bin items by category and report material vs total totals.

    MOCK MODE: this is just a groupby on the synthetic ``category`` column —
    each row already carries a hand-assigned label, so binning is trivial.
    The point of running it here is to exercise the breakdown shape Stage-3
    will reuse; the actual signal-to-noise validation (the plan's "≥ 60%
    material" criterion) requires live akshare data + human review.

    Returns
    -------
    dict
        {
            "by_category": {<category>: <count>},
            "material": <int>,
            "total": <int>,
            "material_ratio": <float in [0,1]>,
        }
    """
    total = int(len(news_df))
    if total == 0:
        return {
            "by_category": {},
            "material": 0,
            "total": 0,
            "material_ratio": 0.0,
        }
    cat_counts = news_df["category"].value_counts().to_dict()
    # Cast counts to plain int for JSON-safety.
    cat_counts = {str(k): int(v) for k, v in cat_counts.items()}
    material = int(news_df["category"].isin(MATERIAL_CATEGORIES).sum())
    return {
        "by_category": cat_counts,
        "material": material,
        "total": total,
        "material_ratio": material / total,
    }


def format_breakdown_table(breakdown: dict) -> str:
    """Render the breakdown dict as a stdout-friendly table."""
    total = breakdown["total"]
    if total == 0:
        return "(empty)"
    by_cat = breakdown["by_category"]
    lines = [
        "category       count   share   material?",
        "-------------  -----   -----   ---------",
    ]
    for cat in CATEGORIES:
        n = by_cat.get(cat, 0)
        share = n / total if total else 0.0
        flag = "yes" if cat in MATERIAL_CATEGORIES else "no"
        lines.append(f"{cat:<13}  {n:>5}   {share:>5.1%}   {flag}")
    lines.append(
        f"\nmaterial: {breakdown['material']}/{total} "
        f"= {breakdown['material_ratio']:.1%}"
    )
    return "\n".join(lines)


# ── Live path (stubbed) ──────────────────────────────────────────────────────


def _ak_stock_news_em(*args, **kwargs):  # pragma: no cover - thin shim
    """Indirection point so tests can patch the akshare call.

    Imports akshare lazily so the mock-mode path doesn't pay the import cost.
    """
    import akshare as ak

    return ak.stock_news_em(*args, **kwargs)


def fetch_news_one_symbol(code: str, market_suffix: str) -> pd.DataFrame:
    """Live-path: fetch one symbol's news via akshare and normalize to schema.

    Tests patch ``_ak_stock_news_em`` to avoid hitting the network. Column
    names below mirror what ``ak.stock_news_em`` returns (verified against
    the akshare 1.18 source). We don't classify here — the live spike run
    will hand-classify a random 50 items; in production Stage-3 will leave
    ``category`` as NULL until a downstream classifier fills it.
    """
    raw = _ak_stock_news_em(symbol=code)
    raw = raw.rename(
        columns={
            "新闻标题": "title",
            "新闻内容": "abstract",
            "发布时间": "publish_ts",
            "文章来源": "source",
            "新闻链接": "url",
        }
    )
    raw["symbol"] = f"{code}.{market_suffix}"
    raw["publish_ts"] = pd.to_datetime(raw["publish_ts"])
    # Live items are unlabeled until a real classifier runs — None here so the
    # downstream code can detect "needs classification".
    raw["category"] = None
    raw["news_id"] = [
        _news_id(t, u, ts)
        for t, u, ts in zip(raw["title"], raw["url"], raw["publish_ts"], strict=True)
    ]
    return raw[SCHEMA_COLUMNS].reset_index(drop=True)


def fetch_news_live(symbols: list[str]) -> list[pd.DataFrame]:  # pragma: no cover
    """Live-mode entrypoint. Disabled until the user authorizes unmasking."""
    raise NotImplementedError(
        "live path validated by user before unmasking — pass --i-have-authorized-live "
        "and edit fetch_news_live() to iterate akshare's stock_news_em "
        "with a sleep between symbols"
    )


# ── JSON writer ──────────────────────────────────────────────────────────────


def write_json(df: pd.DataFrame, breakdown: dict, out: Path) -> None:
    """Persist items + breakdown as a single JSON artifact.

    JSON (not parquet) because:
      - news rows are heterogeneous-length text; parquet's columnar advantage
        is small here
      - the spike report quotes counts directly from this file, so a
        human-readable artifact is more useful
      - downstream Stage-3 ``sync_news`` writes to MySQL, not parquet, so the
        spike artifact format doesn't gate Stage-3 schema choices
    """
    out.parent.mkdir(parents=True, exist_ok=True)
    serializable = df.copy()
    # ISO-format timestamps so the JSON round-trips cleanly.
    serializable["publish_ts"] = serializable["publish_ts"].dt.strftime(
        "%Y-%m-%dT%H:%M:%S"
    )
    items = serializable.to_dict(orient="records")
    payload = {
        "schema": SCHEMA_COLUMNS,
        "watchlist": WATCHLIST,
        "breakdown": breakdown,
        "items": items,
    }
    # Sort keys + fixed indent so two runs hash identically.
    out.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True),
        encoding="utf-8",
    )


# ── CLI ──────────────────────────────────────────────────────────────────────


DEFAULT_OUT = "/tmp/spike_news.json"
DEFAULT_DAYS = 60
DEFAULT_MATERIAL_RATIO = 0.65


def _build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="s2_akshare_news",
        description="Spike S2: akshare news quality (mock-mode default)",
    )
    mode = p.add_mutually_exclusive_group()
    mode.add_argument(
        "--mock",
        dest="mode",
        action="store_const",
        const="mock",
        help="Use synthetic in-memory news data (default)",
    )
    mode.add_argument(
        "--live",
        dest="mode",
        action="store_const",
        const="live",
        help="Hit real akshare.stock_news_em (disabled in this spike)",
    )
    p.set_defaults(mode="mock")

    p.add_argument(
        "--out",
        type=str,
        default=DEFAULT_OUT,
        help=f"Output JSON path (default: {DEFAULT_OUT})",
    )
    p.add_argument(
        "--days",
        type=int,
        default=DEFAULT_DAYS,
        help=f"Lookback window in calendar days (default: {DEFAULT_DAYS})",
    )
    p.add_argument(
        "--material-ratio",
        type=float,
        default=DEFAULT_MATERIAL_RATIO,
        help=(
            "Mock-mode material/total target ratio in [0,1] "
            f"(default: {DEFAULT_MATERIAL_RATIO})"
        ),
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
        # Hard guardrail per S1 pattern.
        fetch_news_live(WATCHLIST)
        return 1

    # ── Mock path ──
    logger.info(
        "mock mode: symbols=%d days=%d material_ratio=%.2f out=%s",
        len(WATCHLIST),
        args.days,
        args.material_ratio,
        out_path,
    )
    t0 = time.monotonic()
    df = generate_mock_news(
        WATCHLIST, days=args.days, material_ratio=args.material_ratio
    )
    breakdown = classify(df)
    write_json(df, breakdown, out_path)
    wall = time.monotonic() - t0

    logger.info(
        "wrote %s items=%d symbols=%d wall_time=%.3fs",
        out_path,
        len(df),
        df["symbol"].nunique(),
        wall,
    )
    print(format_breakdown_table(breakdown))
    return 0


if __name__ == "__main__":
    sys.exit(main())
