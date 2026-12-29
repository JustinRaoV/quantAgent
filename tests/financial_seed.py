"""A small, synthetic time series. Never imported by the installed application."""

import numpy as np

from quantagent.equity.asof import History
from quantagent.equity.financial_store import ROOT, write
from quantagent.equity.vintages import CAPITAL, CLOSE, CORRECTION, ENDS, PIT, empty
from tests.equity_seed import CODES, ETF, sample, seed


def observations():
    periods = [(y, q) for y in range(2017, 2025) for q in range(4) if y < 2024 or q == 0]
    rows = empty(ETF * len(periods) + 1)
    caps = np.zeros(ETF, dtype=CAPITAL)
    for j, code in enumerate(CODES[:ETF]):
        caps[j] = (code, 20160104, 0, (1 + j) * 1_000_000, CLOSE, b"")
        for t, (year, q) in enumerate(periods):
            r = rows[j * len(periods) + t]
            r["code"] = code
            r["period"] = year * 10000 + ENDS[q]
            r["known"] = r["published"] = year * 10000 + [425, 821, 1022, 10412][q]
            r["source"] = PIT
            r["matched"] = 1
            r["shares"] = caps[j]["shares"]
            r["share_day"] = caps[j]["end"]
            scale = (1 + j) * 1_000_000
            r["parent"] = scale * (q + 1) * (0.15 + 0.01 * (year - 2017) + 0.002 * j)
            r["core"] = r["parent"] * (0.8 + j / 100)
            r["sales"] = r["revenue"] = r["parent"] * (8 + j / 4)
            r["gross"] = r["sales"] * (0.45 - 0.01 * j)
            r["cash"] = r["parent"] * (1 + 0.02 * j)
            r["equity"] = scale * (4 + j / 4 + 0.1 * t)
            r["bps"] = r["equity"] / scale
            r["ocfps"] = r["cash"] / scale
            r["sps"] = r["tps"] = r["sales"] / scale
            r["eps"] = r["parent"] / scale
            r["roa_ytd"] = 3 + j + t / 10
            r["asset_turn"] = 0.2 + j / 20
            r["roe"] = 10 + j + t / 10
            r["gross_margin"] = 45 - j + t / 10
            r["net_margin"] = 12 - j / 4
            r["op_margin"] = 18 - j / 4
            r["sales_cost"] = j + 1
            r["admin_cost"] = j / 2 + 1
            r["finance_cost"] = j - 3
            r["debt"] = 20 + j * 5
            r["current"] = 2 + j / 10
            r["quick"] = 1 + j / 10
            r["current_assets"] = 45 + j
            r["short_debt"] = 40 + j
            r["collection"] = 100 - j
            r["cash_debt"] = 10 + j
            r["cash_margin"] = 20 - j
    # The following annual revision arrives after the next first quarter. Preserve both.
    rows[-1] = rows[23]
    rows[-1]["known"] = 20230707
    rows[-1]["source"] = CORRECTION
    rows[-1]["parent"] += 100_000
    rows[-1]["eps"] += 0.1
    return rows, caps


def attach(market=None, records=None, caps=None):
    tape = market or sample(flat=False)
    r, c = observations()
    tape.financial = History(
        tape,
        records if records is not None else r,
        caps if caps is not None else c,
        dict(through=tape.meta["dates"][-1]),
    )
    return tape


def install(folder):
    path = folder / ROOT
    work = path / "v"
    work.mkdir(parents=True)
    r, c = observations()
    key = write(work, r, c, "2024-06-21", "2024-07-01")
    work.rename(path / key)
    (path / "current").write_text(key)
    return key


if __name__ == "__main__":
    import os
    from pathlib import Path

    from quantagent.__main__ import main
    from tests.screen_seed import seed as quotes

    os.umask(0o077)
    root = Path(os.environ["QUANTAGENT_HOME"])
    if not root.name.startswith("qa-test-") or root.is_symlink() or list(root.iterdir()):
        raise ValueError("Empty temporary test directory required")
    quotes(root)
    seed(root)
    install(root)
    main()
