"""Tiny, synthetic exchange for offline tests only. Never used in the installed app."""

import os
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from quantagent.equity.archive import DATA, LISTED, PRICE_SCALE, TRADED, Market, matrices, seal
from quantagent.equity.sources import LINKS

CODES = [
    "000001.SZ",
    "600001.SH",
    "600036.SH",
    "600519.SH",
    "688001.SH",
    "300001.SZ",
    "000002.SZ",
    "600003.SH",
    "600004.SH",
    "600005.SH",
    "600006.SH",
    "600007.SH",
    "510300.SH",
    "518880.SH",
    "513100.SH",
    "512890.SH",
]
NAMES = [
    "甲银行",
    "甲股份",
    "丙银行",
    "测试酒业",
    "科创甲",
    "创业甲",
    "乙股份",
    "丙股份",
    "丁股份",
    "示例退",
    "戊股份",
    "己股份",
    "基准ETF",
    "黄金ETF甲",
    "纳指ETF甲",
    "红利ETF甲",
]
ETF = 12


def sample(*, flat=True):
    days = [date(2019, 1, 1) + timedelta(days=i) for i in range(2000)]
    days = [d for d in days if d.weekday() < 5]
    items = []
    for j, s in enumerate(CODES):
        board = (
            "沪市 ETF"
            if j >= ETF
            else "科创板"
            if j == 4
            else "创业板"
            if j == 5
            else "深市主板"
            if s.endswith("SZ")
            else "沪市主板"
        )
        items.append(
            dict(
                symbol=s,
                name=NAMES[j],
                board=board,
                kind="stock" if j < ETF else "etf",
                listed=days[0].isoformat(),
            )
        )
    summary = dict(
        first="2020-03-01",
        start=str(days[0]),
        last=str(days[-1]),
        stocks=ETF,
        etfs=4,
        edition="202406",
        delisted=0,
        renamed=0,
        days=len(days),
        links=LINKS,
        checks=dict(sessions=len(days) * len(CODES), terminal_gaps=0, uncertain=0),
        source_sha256="0" * 64,
        modified="test",
        source="offline",
    )
    meta = dict(
        summary=summary, dates=list(map(str, days)), assets=items, fingerprint="a" * 64, actions=[]
    )
    cols = matrices(None, (len(days), len(CODES)))
    cols["flags"][:] = LISTED | TRADED
    cols["volume"][:] = 50000000
    cols["amount"][:] = 50000
    cols["opening"][:] = cols["close"][:] = 10 * PRICE_SCALE
    cols["upper"][:] = 11 * PRICE_SCALE
    cols["lower"][:] = 9 * PRICE_SCALE
    if not flat:
        for j in range(len(items)):
            t = np.arange(len(days))
            close = np.rint(10000 + 800 * np.sin((t + 5 * j) / (11 + j)) + t * (j / 8)) * 10
            cols["close"][:, j] = close
            cols["opening"][1:, j] = close[:-1]
            cols["change"][1:, j] = close[1:] / close[:-1] - 1
            cols["upper"][1:, j] = np.rint(close[:-1] * 1.1)
            cols["lower"][1:, j] = np.rint(close[:-1] * 0.9)
            cols["trailing"][:, j] = j / 2
        items[9]["exit"] = str(days[-180])
        cols["flags"][-180:, 9] = 0
        summary["delisted"] = 1
        summary["checks"]["sessions"] -= 180
    return Market(meta, cols)


def seed(folder):
    tape = sample(flat=False)
    # The synthetic HTTP fixture has no cash distribution events. Unit tests of
    # factor direction separately inject nonzero dividend scores without events.
    tape.trailing[:] = 0
    root = folder / "equity"
    tmp = root / "testing"
    tmp.mkdir(parents=True)
    data = matrices(tmp / DATA, tape.flags.shape, create=True)
    for name, x in data.items():
        x[:] = getattr(tape, name)
        x.flush()
    meta = tape.meta.copy()
    del meta["fingerprint"]
    key = seal(tmp, meta)
    tmp.rename(root / key)
    (root / "current").write_text(key + "\n")
    return key


if __name__ == "__main__":
    from quantagent.__main__ import main
    from tests.screen_seed import seed as screen

    os.umask(0o077)
    root = Path(os.environ["QUANTAGENT_HOME"])
    if not root.name.startswith("qa-test-") or root.is_symlink() or list(root.iterdir()):
        raise ValueError("Empty temporary test directory required")
    screen(root)
    seed(root)
    main()
