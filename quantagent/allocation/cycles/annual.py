"""Independent, once-a-year USD stress. No backfilling the RMB or monthly histories."""

from __future__ import annotations

import re

import numpy as np
from bs4 import BeautifulSoup

from ...db import Problem

URL = "https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/histretSP.html"
# Year, total return for S&P, bills, Treasury, gold; the same four cumulative wealth columns.
PICK = (0, 1, 3, 4, 7, 8, 10, 11, 14)
WEIGHTS = {
    "equal": (50, 0, 25, 25),
    "weather": (30, 0, 55, 15),
    "split": (25, 25, 25, 25),
    "balanced": (60, 0, 40, 0),
}
EPISODES = [
    ("完整年度", 1928, 2024),
    ("早期制度", 1928, 1974),
    ("1975 年以来", 1975, 2024),
    ("大萧条初期", 1929, 1932),
    ("战后物价调整", 1946, 1948),
    ("利率长期上行", 1965, 1981),
    ("石油冲击", 1973, 1974),
    ("黄金长期逆风", 1980, 1999),
    ("互联网泡沫破裂", 2000, 2002),
    ("全球金融危机", 2008, 2008),
    ("股债双跌", 2022, 2022),
]


def extract_annual(content: bytes):
    """Normalize the public HTML table. Never execute any workbook code or embedded scripts."""
    doc = BeautifulSoup(content, "html.parser")
    found = {}
    seen_header = False
    for tr in doc.select("tr"):
        cols = [" ".join(cell.stripped_strings) for cell in tr.select("th,td")]
        if not cols or len(cols) < len(PICK):
            continue
        if cols[0].strip() == "Year":
            header = ["".join(c.split()).lower() for c in cols]
            seen_header = all(
                word in header[j]
                for j, word in [(1, "s&p500"), (3, "t.bill"), (4, "bond"), (7, "gold")]
            )
            continue
        if not seen_header or not re.fullmatch(r"19\d\d|20\d\d", cols[0]):
            continue
        y = int(cols[0])
        if not 1928 <= y <= 2025:
            continue
        if len(cols) < 15 or y in found or not all("%" in cols[j] for j in PICK[1:5]):
            raise ValueError("年度字段")

        def number(value):
            return float(re.sub(r"[\s,$%]", "", value))

        found[y] = str(y) + "," + ",".join(f"{number(cols[j]):.2f}" for j in PICK[1:])
    if set(found) != set(range(1928, 2026)):
        raise ValueError("年度表不完整")
    return ("\n".join(found[y] for y in sorted(found)) + "\n").encode()


def annual_data(src):
    """Reconcile annual return columns against the cumulative columns, within rounding."""
    values = np.array(
        [[float(c) for c in s.split(",")] for s in src.text("annualNYU").splitlines()]
    )
    if (
        values.shape != (98, 9)
        or not np.all(np.isfinite(values))
        or not np.array_equal(values[:, 0], np.arange(1928, 2026))
        or np.min(values[:, 5:]) <= 0
        or np.min(values[:, 1:5]) <= -100
    ):
        raise Problem("美国年度参照表不完整")
    prior = np.vstack([np.full(4, 100.0), values[:-1, 5:]])
    discrepancy = np.abs(100 * (values[:, 5:] / prior - 1) - values[:, 1:5])
    # Published dollar amounts and rates are both rounded to 0.01.
    # The January 2026 vintage disagrees on the 2025 bond. End all comparisons in 2024.
    if discrepancy[:-1].max() > 0.025:
        raise Problem("美国年度回报与期末值不一致")
    return values[:-1, 1:5] / 100, round(float(discrepancy[-1, 2]), 5)


def _stats(x, cpi, first):
    path = np.r_[1.0, np.cumprod(1 + x)]
    real = path * cpi[0] / cpi
    n = len(x)
    drawdown = path / np.maximum.accumulate(path) - 1

    def pct(x):
        return round(float(x) * 100, 5)

    def worst(span):
        if n < span:
            return None
        rates = (real[span:] / real[:-span]) ** (1 / span) - 1
        i = int(np.argmin(rates))
        return dict(
            value=pct(rates[i]),
            start=first + i,
            end=first + i + span - 1,
            losses=int((rates < 0).sum()),
            n=len(rates),
        )

    return dict(
        cagr=pct(path[-1] ** (1 / n) - 1),
        total=pct(path[-1] - 1),
        drawdown=pct(drawdown.min()),
        real=pct(real[-1] ** (1 / n) - 1),
        realTotal=pct(real[-1] - 1),
        realDD=pct(np.min(real / np.maximum.accumulate(real) - 1)),
        five=worst(5),
        ten=worst(10),
        twenty=worst(20),
    )


def annual_experiment(panel, src):
    if "annualNYU" not in src.manifest:
        return None
    data, last_gap = annual_data(src)
    cpi = np.array([panel.levels["usCPI"][str(y) + "-12"] for y in range(1927, 2025)])
    paths = {k: data @ (np.asarray(w) / 100) for k, w in WEIGHTS.items()}
    events = []
    for label, start, end in EPISODES:
        a, b = start - 1928, end - 1928 + 1
        rows = {k: _stats(x[a:b], cpi[a : b + 1], start) for k, x in paths.items()}
        events.append(dict(label=label, first=start, last=end, rows=rows))
    # Independently compare the early synthetic metal proxy and the monthly bond
    # model against the university's yearly table.
    cross = {}
    for role, col, start, end in [
        ("earlyGold", 3, 1969, 1979),
        ("spot", 3, 1980, 2024),
        ("model10USD", 2, 1963, 2024),
        ("stocks", 0, 1928, 2024),
        ("bills", 1, 1928, 2024),
    ]:
        actual = data[start - 1928 : end - 1928 + 1, col]
        modeled = np.array(
            [
                np.prod([1 + panel.r[role][f"{y}-{m:02}"] for m in range(1, 13)]) - 1
                for y in range(start, end + 1)
            ]
        )
        gap = modeled - actual
        i = int(np.argmax(np.abs(gap)))
        cross[role] = dict(
            first=start,
            last=end,
            corr=round(float(np.corrcoef(actual, modeled)[0, 1]), 5),
            annualDifference=round(float(np.mean(gap)) * 100, 5),
            worstAt=start + i,
            worst=round(float(gap[i]) * 100, 5),
        )
    return dict(
        first=1928,
        last=2024,
        lastGap=last_gap,
        events=events,
        cross=cross,
        yearly={k: np.round(x * 100, 7).tolist() for k, x in paths.items()},
        weights=WEIGHTS,
    )
