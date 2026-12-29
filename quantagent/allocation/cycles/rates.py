"""Post-protocol sensitivity. Benchmarking a whole rolling index is not locking a yield."""

from __future__ import annotations

from datetime import date

import numpy as np
from bs4 import BeautifulSoup

from . import END, PLANS, add, months
from .metrics import measure, mix, pct, quantiles, relation, rolling
from .parse import daily_to_monthly, require, unique


def curve(src):
    rates = {3: {}, 5: {}, 10: {}}
    for y in range(2006, 2027):
        s = BeautifulSoup(src.text("curve" + str(y)), "html.parser")
        rows = [[e.get_text(strip=True) for e in r.select("th,td")] for r in s.select("tr")]
        require(
            ["曲线名称", "日期", "3月", "6月", "1年", "3年", "5年", "7年", "10年", "30年"] in rows,
            "中债收益率曲线字段",
        )
        for row in rows:
            if not row or row[0] != "中债国债收益率曲线":
                continue
            require(len(row) == 10 and row[1].startswith(str(y)), "中债收益率日期")
            for term, i in [(3, 2), (5, 6), (10, 8)]:
                unique(rates[term], row[1], float(row[i]))
    return {term: daily_to_monthly(data) for term, data in rates.items()}


def price_return(rate: float, delta: float, tenor: int):
    """Simplified one-year holding, two coupons retained as cash. Rates are percent, delta bp."""
    require(tenor in (5, 10) and -100 <= delta <= 100 and rate > 0, "利率压力参数")
    y = (rate + delta / 100) / 200
    n = 2 * (tenor - 1)
    pv = (1 + y) ** (-n)
    price = pv + rate / 200 * ((1 - pv) / y if y else n)
    return price + rate / 100 - 1


def gap_table(month_list, cn, us, rmb_returns, china_returns):
    """Month m spread determines only the label for returns from m+1 to m+h."""
    gaps = np.array([us[m] - cn[m] for m in month_list])
    result = []
    for h in [12, 36, 60, 120]:

        def annualized(gains, h=h):
            v = np.r_[1.0, np.cumprod(1 + gains)]
            return (v[h:] / v[:-h]) ** (12 / h) - 1

        diffs = annualized(rmb_returns) - annualized(china_returns)
        require(len(diffs) == len(gaps) - h, "起始利率持有期")
        for high in [True, False]:
            idx = np.flatnonzero((gaps[:-h] > 0) == high)
            disjoint = 0
            next_allowed = 0
            for i in idx:
                if i >= next_allowed:
                    disjoint += 1
                    next_allowed = i + h
            x = diffs[idx]
            result.append(
                dict(
                    months=h,
                    higher=high,
                    n=len(idx),
                    disjoint=disjoint,
                    wins=int((x > 0).sum()),
                    summary=quantiles(x),
                    first=month_list[idx[0]] if len(idx) else None,
                    last=month_list[idx[-1]] if len(idx) else None,
                )
            )
    return result


def outlook(panel, data):
    result = {}
    for term, key, usa, first in [(10, "cn7", "us7", "2006-03"), (5, "cn5", "us5", "2007-01")]:
        ys, ds = data[term]
        fxkey = "yield" + str(term)
        rates = panel.levels[fxkey]
        require(ds[END] == panel.dates[fxkey][END] == "2026-11-30", "中美收益率时点")
        left, right = ys[END], rates[END]
        s = months(first, END)
        windows = gap_table(s, ys, rates, panel.take(usa, s[1:]), panel.take(key, s[1:]))
        scenarios = []
        for home, abroad in [
            (0, 0),
            (100, 100),
            (-100, -100),
            (0, 100),
            (0, -100),
            (100, 0),
            (-100, 0),
        ]:
            a = price_return(left, home, term)
            b = price_return(right, abroad, term)
            scenarios.append(
                dict(
                    cnShift=home,
                    usShift=abroad,
                    cn=pct(a),
                    us=pct(b),
                    threshold=pct((1 + a) / (1 + b) - 1),
                )
            )
        gap = [round(rates[m] - ys[m], 5) for m in s]
        result[str(term)] = dict(
            date=ds[END],
            cn=left,
            us=right,
            spread=gap[-1],
            periods=s,
            historyCN=[ys[m] for m in s],
            historyUS=[rates[m] for m in s],
            spreadSeries=gap,
            scenarios=scenarios,
            outcomes=windows,
        )
    return result


def bill_returns(annual, dates):
    """Stylized 91-day discount bill, marked at the next month's 3-month rate."""
    r = {}
    for m, v in annual.items():
        prev = add(m, -1)
        if prev not in annual:
            continue
        days = (date.fromisoformat(dates[m]) - date.fromisoformat(dates[prev])).days
        require(14 <= days <= 45, "短券计息天数")
        r[m] = (1 + annual[prev] * 91 / 36500) / (1 + v * (91 - days) / 36500) - 1
    return r


def permanent(panel, bills):
    r = bill_returns(*bills)
    start = "2006-04"
    t = months(start, END)
    x = np.array([r[m] for m in t])
    cpi = panel.take("cpi", [add(start, -1), *t], levels=True)
    result = {}
    for k in ("split", "permanent"):
        for bond in ("cn7", "cn10p", "us7", "us20"):
            w = PLANS[k].copy()
            w[bond] = w.pop("cn7")
            conditions = {}
            for tag, override in [("zero", {}), ("bill", {"cash": x})]:
                ret = mix(panel, w, t, override=override)
                a = measure(ret, t, prices=cpi)
                h = rolling(ret, t, 60, cpi)
                conditions[tag] = a | dict(realMin=h["realMin"], realLoss=h["realLoss"])
            result[k + "_" + bond] = dict(equity=k, bond=bond, **conditions)
    segments = []
    for a, b in [(start, "2016-08"), ("2017-04", END)]:
        st = months(a, b)
        fund = panel.take("money", st)
        short = np.array([r[m] for m in st])
        segments.append(
            dict(
                first=a,
                last=b,
                bill=measure(short, st),
                money=measure(fund, st),
                correlation=relation(short, fund),
            )
        )
    reference = {
        k: measure(mix(panel, PLANS[k], t), t, prices=cpi) for k in ("equal", "weather", "eq40")
    }
    return dict(
        first=start,
        last=END,
        bill=measure(x, t),
        reference=reference,
        dates=[bills[1][m] for m in ["2006-03", *t]],
        yields=[bills[0][m] for m in ["2006-03", *t]],
        monthly=np.round(100 * x, 10).tolist(),
        rows=result,
        checks=segments,
    )
