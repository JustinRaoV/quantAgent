"""Exploratory stresses; no selection step and no new portfolio weights."""

from __future__ import annotations

import numpy as np

from . import END, PLANS, START, add, months
from .metrics import measure, mix, rolling


def replace_growth(x, annual):
    """Set an asset's full-period geometric return in percentage points.
    This requires future data by construction. Never use it in a mandate.
    """
    log = np.log1p(x)
    return np.expm1(log - log.mean() + np.log1p(annual / 100) / 12)


def combined_stress(panel, outlook):
    dates = months(START, END)
    cpi = panel.take("cpi", [add(START, -1), *dates], levels=True)
    # Every row is costed identically. Retain the sequencing and covariance
    # of log shocks. Reduced drift is not an estimate of fair value or return.
    assumptions = {
        "cn5": outlook["5"]["cn"],
        "cn7": outlook["10"]["cn"],
        "us7USD": outlook["10"]["us"],
    }
    home = {k: replace_growth(panel.take(k, dates), assumptions[k]) for k in ("cn5", "cn7")}
    no_rally = {k: replace_growth(panel.take(k, dates), 0) for k in ("ndx", "gold")}
    alternative = {"div": panel.take("broad", dates)}
    abroad = replace_growth(panel.take("us7USD", dates), assumptions["us7USD"])
    cases = [
        ("fee", {}),
        ("yields", home | {"us7": (1 + abroad) * (1 + panel.take("fx", dates)) - 1}),
        ("flat", no_rally),
        ("broad", no_rally | alternative),
    ]
    for fx, label in [(0, "stable"), (-3, "weak"), (3, "strong")]:
        adjusted = (1 + abroad) * (1 + replace_growth(panel.take("fx", dates), fx)) - 1
        cases.append((label, home | no_rally | alternative | {"us7": adjusted}))
    rows = {}
    for key in (
        "equal",
        "weather",
        "split",
        "permanent",
        "eq40",
        "equalCN",
        "equalMix",
        "equalUS",
        "weatherUS",
        "splitUS",
    ):
        pack = {}
        for name, fields in cases:
            x = mix(panel, PLANS[key], dates, friction=1, override=fields)
            a = measure(x, dates, prices=cpi)
            horizon = rolling(x, dates, 60, cpi)
            pack[name] = a | dict(realMin=horizon["realMin"], realLoss=horizon["realLoss"])
        rows[key] = pack
    return dict(rates=assumptions, rows=rows)
