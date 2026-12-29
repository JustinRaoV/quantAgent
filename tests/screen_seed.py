"""Synthetic inputs for tests and the opt-in, disposable development market only."""

from datetime import datetime, timedelta
from decimal import Decimal as D
from pathlib import Path
from unittest.mock import patch

from quantagent import exchange, funds, screen_series, valuation
from quantagent.db import TZ, today
from quantagent.universe import Universe

A, B, C = "513100.SH", "513300.SH", "159941.SZ"
FIXED = "518880.SH"
SHARE = "600001.SH"
BEIJING = "920001.BJ"
FLOORS = {"沪市 ETF": 1, "深市 ETF": 1, "沪市主板": 1, "北交所": 1}


def fund(symbol=A, name="纳指ETF甲", index="NDX", **options):
    row = dict(
        name=name,
        symbol=symbol,
        listed="2019-01-01",
        kind="etf",
        board="沪市 ETF" if symbol.endswith("SH") else "深市 ETF",
        currency="CNY",
        manager="甲基金",
        rawIndex=index,
        rawTracker="",
        category="33",
        active=False,
        cash=False,
    )
    return row | options


def sample():
    return [
        fund(),
        fund(B, "纳指ETF乙", manager="乙基金"),
        fund(C, "纳指ETF丙", manager="丙基金"),
        fund(FIXED, "黄金ETF甲", "", rawTracker="黄金9999", category="06"),
        fund("512890.SH", "红利低波ETF甲", "H30269", category="01"),
        dict(
            name="甲股份",
            symbol=SHARE,
            listed="2018-04-01",
            kind="stock",
            board="沪市主板",
            currency="CNY",
            area="上海",
            sector="制造",
        ),
        dict(
            name="乙股份",
            symbol=BEIJING,
            listed="2021-12-10",
            kind="stock",
            board="北交所",
            currency="CNY",
            area="上海市",
            sector="制造",
        ),
    ]


def bar(day, price, volume=100000):
    return dict(day=str(day), open=price, close=price, high=price, low=price, volume=volume)


def seed(folder: Path, *, extra=(), days_back=480, series=None):
    u = Universe(folder)
    listings = sample() + list(extra)
    with patch.object(exchange, "MINIMUM", FLOORS):
        u.update_directory(listings)
    end = today() - timedelta(days=1)
    while end.weekday() > 4:
        end -= timedelta(days=1)
    days = [
        end - timedelta(days=i)
        for i in range(days_back, -1, -1)
        if (end - timedelta(days=i)).weekday() < 5
    ]
    stamp = datetime.combine(end, datetime.min.time(), TZ).replace(hour=17).isoformat()
    reports, quotes, profiles, batch = {}, {}, {}, []
    for j, r in enumerate(listings):
        s = r["symbol"]
        prices = [
            bar(d, str(D(1 + j) + D(i * (1 + j % 3)) / 1000), 100000 * (j + 1))
            for i, d in enumerate(days[j:])
        ]
        if series:
            prices = series(s, prices)
        px = float(prices[-1]["close"])
        q = quotes[s] = dict(
            at=stamp,
            quoteRead=stamp,
            traded=True,
            previous=round(px - 0.001, 3),
            price=px,
            open=px,
            low=px,
            high=px,
            amount=round(px * prices[-1]["volume"], 2),
            volume=prices[-1]["volume"],
            pct=0.1,
            turnover=0.4,
            bid=round(px - 0.001, 3),
            ask=round(px + 0.001, 3),
            spread=round(20 / px, 4),
        )
        if series:
            previous = float(prices[-2]["close"])
            q.update(
                previous=previous,
                pct=round(100 * (px / previous - 1), 4),
                **{k: float(prices[-1][k]) for k in ("open", "high", "low")},
            )
        if r["kind"] == "stock":
            q.update(pe=11 if s == SHARE else -5, pb=1.5, cap=200 + j, floatCap=100 + j)
            reports[s] = dict(
                period="2024-09-30",
                published="2024-10-31",
                industry="机械设备",
                roe=11.4,
                sales=3000000,
                profit=330000 if s == SHARE else -10000,
                salesGrowth=10,
                profitGrowth=8,
            )
            batch.append(
                screen_series.build_chart(r, prices, q, stamp, factors=[["2010-01-01", "1"]])
            )
        else:
            family = r["rawTracker"] or (
                "纳斯达克100指数" if r["rawIndex"] == "NDX" else "中证红利低波动指数"
            )
            profiles[s] = funds.Profile(
                symbol=s,
                full=r["name"] + "测试基金",
                kind="ETF",
                fee=0.15 if j else 0.55,
                custody=0.05,
                tracker=family,
                size=100 + j,
                size_day=end,
                manager=r["manager"],
                fetched=stamp,
            ).model_dump(mode="json")
            nav = funds.NetWorth(
                symbol=s,
                values=[dict(day=b["day"], value=D(b["close"]) - D(".001")) for b in prices],
                fetched=stamp,
            )
            q.update(iopv=round(px - 0.001, 3), premium=0.1)
            batch.append(screen_series.build_chart(r, prices, q, stamp, events=([], []), nav=nav))
    for k, v in (("profile", profiles), ("quote", quotes), ("report", reports)):
        u.save_batch(k, v)
    for j, (quarter, published) in enumerate(
        [("2024-03-31", "2024-04-30"), ("2024-06-30", "2024-08-31")], 1
    ):
        u.save_quarter(
            quarter,
            {
                s: r
                | dict(sales=1000000 * j, profit=100000 * j, period=quarter, published=published)
                for s, r in reports.items()
            },
        )
    u.save_charts(batch)
    u.save_values({"NDX": valuation.point("NDX", "纳指100", end, "dj", indexPE=25, indexPB=3)})
    return u


if __name__ == "__main__":
    import os

    from quantagent.__main__ import main

    os.umask(0o077)
    root = Path(os.environ["QUANTAGENT_HOME"])
    if not root.name.startswith("qa-test-") or root.is_symlink() or list(root.iterdir()):
        raise ValueError("Empty temporary test directory required")
    seed(root)
    main()
