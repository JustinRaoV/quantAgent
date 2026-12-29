"""Synthetic 160-name market for offline end-to-end tests, never imported by production."""

import os
from datetime import date, timedelta
from pathlib import Path

import numpy as np

from quantagent.equity.archive import DATA, LISTED, TRADED, matrices, seal
from quantagent.equity.financial_store import ROOT, write
from quantagent.equity.neutral import PROTOCOL as P
from quantagent.equity.neutral import edition
from tests.equity_seed import sample
from tests.financial_seed import observations


def install(folder):
    # Pick only industry labels from the dated public map. Prices, company names,
    # volumes and all accounting values are invented solely inside this fixture.
    _, k, g = edition(date(2016, 1, 29))
    main = (k < 3000) | ((k >= 600000) & (k < 604000))
    indices = [n for code in (39, 26, 38, 70, 27, 35, 36, 52) for n in k[main & (g == code)][:20]]
    tickers = [f"{n:06d}." + ("SZ" if n < 3000 else "SH") for n in indices]
    stocks = len(tickers)
    tickers += [P["baseline"], *P["diversified"]]
    assets = []
    for j, s in enumerate(tickers):
        b = ("沪市" if s.endswith("SH") else "深市") + ("主板" if j < stocks else " ETF")
        assets.append(
            dict(
                symbol=s,
                name=f"测试标的{j}",
                board=b,
                kind="stock" if j < stocks else "etf",
                listed="2015-01-01",
            )
        )
    first = date(2015, 1, 1)
    end = date(2025, 1, 31)
    days = [first + timedelta(days=k) for k in range(1 + (end - first).days)]
    days = [d.isoformat() for d in days if d.weekday() < 5]
    count = len(days)
    summary = dict(
        sample().summary,
        first="2016-01-04",
        start=days[0],
        last=days[-1],
        stocks=stocks,
        etfs=len(tickers) - stocks,
        days=count,
        edition="202501",
        checks=dict(sessions=len(tickers) * count),
    )
    part = folder / "equity" / "building"
    part.mkdir(parents=True)
    data = matrices(part / DATA, (count, len(tickers)), create=True)
    rng = np.random.default_rng(392)
    market = rng.normal(0.00005, 0.004, (count, 1))
    trend = np.linspace(-0.0004, 0.0007, len(tickers))
    change = market + trend + rng.normal(0, 0.005, (count, len(tickers)))
    closes = np.round(1000 * np.cumprod(1 + change, axis=0)) * 100
    data["flags"][:] = LISTED | TRADED
    data["volume"][:] = 50_000_000
    data["amount"][:] = np.linspace(10_000, 90_000, len(tickers))
    data["upper"][1:] = np.rint(closes[:-1] * 1.1)
    data["lower"][1:] = np.rint(closes[:-1] * 0.9)
    data["close"][:] = closes
    data["opening"][1:] = closes[:-1]
    data["change"][1:] = closes[1:] / closes[:-1] - 1
    for column in data.values():
        column.flush()
    key = seal(part, dict(summary=summary, assets=assets, dates=days, actions=[]))
    part.rename(part.parent / key)
    (part.parent / "current").write_text(key)
    r, c = observations()
    normal = r[:-1].reshape(len(c), -1)
    copied = []
    caps = []
    for i, code in enumerate(tickers[:stocks]):
        x = normal[i % len(c)].copy()
        x["code"] = code
        x["share_day"] = 20150105
        earlier = x[x["period"] < 20200101].copy()
        for f in ("period", "known", "published"):
            earlier[f] -= 30000
        earlier["share_day"] = 20130102
        copied.extend([earlier, x])
        cap = c[i % len(c) : i % len(c) + 1].copy()
        cap["code"] = code
        cap["end"] = 20130102
        caps.append(cap)
    tmp = folder / ROOT / "building"
    tmp.mkdir(parents=True)
    key = write(tmp, np.concatenate(copied), np.concatenate(caps), days[-1], days[-1])
    tmp.rename(tmp.parent / key)
    (tmp.parent / "current").write_text(key)


if __name__ == "__main__":
    from quantagent.__main__ import main

    os.umask(0o077)
    root = Path(os.environ["QUANTAGENT_HOME"])
    if not root.name.startswith("qa-test-") or root.is_symlink() or list(root.iterdir()):
        raise ValueError("Empty temporary test directory required")
    install(root)
    main()
