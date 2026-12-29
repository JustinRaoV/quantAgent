"""Reproduce a run with post-cutoff prices, actions and exit markers physically excluded."""

from __future__ import annotations

import hashlib
from itertools import zip_longest

from ..db import Problem, dump
from ..types import Day
from .archive import LAYOUT, Market
from .portfolio import compose
from .service import Replay
from .simulation import simulate
from .spec import Basket, Mandate


class Checkpoint(Replay):
    study: Mandate | Basket
    until: Day


def past_only(tape: Market, i: int):
    """Slice the time axis and the event stream. Keep stable column ids and historical code changes."""
    last = tape.meta["dates"][i]
    assets = []
    for item in tape.assets:
        if item.get("exit", "") > last:
            item = {
                k: v
                for k, v in item.items()
                if k
                not in (
                    "exit",
                    "conversion",
                    "exit_source",
                    "last_trade",
                    "payments",
                    "halt_source",
                )
            }
        elif (swap := item.get("conversion")) and swap["available"] > last:
            item = {
                **item,
                "conversion": dict(
                    available="9999-12-31", successor=swap["successor"], source=swap["source"]
                ),
            }
        assets.append(item)
    # The action map also allows tests with externally injected events.
    actions = [
        {**item, "i": day, "col": col}
        for day, items in tape.actions.items()
        if day <= i
        for col, item in items.items()
    ]
    meta = dict(
        tape.meta,
        dates=tape.meta["dates"][: i + 1],
        assets=assets,
        actions=actions,
        summary={
            **tape.summary,
            "days": i + 1,
            "last": last,
            "delisted": sum("exit" in a for a in assets[: tape.stock_count]),
            "retired_etfs": sum("exit" in a for a in assets[tape.stock_count :]),
        },
    )
    clipped = Market(meta, {name: getattr(tape, name)[: i + 1] for name in LAYOUT})
    if getattr(tape, "financial", None) is not None:
        clipped.financial = tape.financial.prefix(clipped)
    return clipped


def comparison(expected, actual):
    for a, b in zip_longest(expected, actual):
        if a != b:
            return dict(ok=False, count=len(actual), first=(a or b)[0])
    return dict(ok=True, count=len(actual))


def records(run, last, *, compact=False):
    # A basket can contain eight large weekly runs. Keep dated digests for each
    # sleeve instead of retaining all full candidate, position and fill records.
    def record(day, row):
        return day, hashlib.sha256(dump(row).encode()).digest() if compact else row

    fields = ("signal", "first", "nav", "cash", "prior", "targets", "screen", "deferred")
    # Execution receipts can mature later, e.g. if a deferred purchase is still pending.
    result = {
        "signals": [
            record(c["signal"], {k: c.get(k) for k in (*fields, "policy")})
            for c in run["cycles"]
            if c["first"] <= last
        ]
    }
    for key in ("orders", "events", "curve"):
        result[key] = [record(v["day"], v) for v in run[key] if v["day"] <= last]
    return result


def check_records(expected, actual):
    return {key: comparison(expected[key], actual[key]) for key in expected}


def validate_prefix(full, early):
    return check_records(records(full, early["end"]), records(early, early["end"]))


def portfolio_checks(study, tape, until, trimmed):
    before = {}
    observed = {}

    def collect(name, run):
        before[name] = records(run, until, compact=True)

    def verify(name, run):
        observed[name] = check_records(before.pop(name), records(run, until, compact=True))

    full = compose(study, tape, observe=collect)
    early = compose(study.model_copy(update={"end": until}), trimmed, observe=verify)
    if before or len(observed) != len(study.sleeves):
        raise Problem("分段复测缺少子策略证据")
    checks = {}
    for field in ("signals", "orders", "events", "curve"):
        items = [d[field] for d in observed.values()]
        count = sum(x["count"] for x in items)
        if field == "curve":
            # Inspect each sleeve AND the independent daily aggregation.
            items.append(
                comparison(
                    [(v["day"], v) for v in full["curve"] if v["day"] <= until],
                    [(v["day"], v) for v in early["curve"]],
                )
            )
            count = len(early["curve"])
        mismatch = [v["first"] for v in items if not v["ok"]]
        checks[field] = dict(
            ok=not mismatch, count=count, **({"first": min(mismatch)} if mismatch else {})
        )
    return full, early, checks, observed


def partition(study, tape, until, full=None):
    start, end = tape.interval(study)
    pivot = tape.before_or_on(until)
    if pivot < start + 1 or end - pivot < 2:
        raise Problem("分段两侧各需至少两个交易日，请调整分界日期")
    trimmed = past_only(tape, pivot)
    until = tape.dates[pivot]
    if isinstance(study, Basket):
        full, early, checks, observed = portfolio_checks(study, tape, until, trimmed)
        run = compose
    else:
        if full is None:
            full = simulate(study, tape)
        early = simulate(study.model_copy(update={"end": until}), trimmed)
        checks = validate_prefix(full, early)
        observed = {}
        run = simulate

    def stats(result):
        return dict(
            start=result["start"],
            end=result["end"],
            sessions=result["sessions"],
            stats=result["stats"],
            benchmark=result["benchmark"],
        )

    try:
        later = stats(run(study.model_copy(update={"start": tape.dates[pivot + 1]}), tape))
        issue = None
    except Problem as exc:
        later = None
        issue = str(exc)
    return dict(
        run_id=full["run_id"],
        fingerprint=tape.fingerprint,
        through=until,
        checks=checks,
        members=observed,
        ok=all(c["ok"] for c in checks.values()),
        early=stats(early),
        later=later,
        issue=issue,
    )


def check_financial_replay(tape):
    """Offline smoke study. Compare prefix transactions and an independent issuer/date scan."""
    from bisect import bisect_left
    from datetime import date

    import numpy as np

    from .asof import stamp
    from .fundamentals import CATALOG, FINANCIAL, asof, calculate
    from .research import clean, proof
    from .service import Evidence
    from .signals import section

    if tape.financial is None:
        raise Problem("缺少历史财报")
    end = tape.before_or_on(date.fromisoformat(tape.financial.summary["through"]))
    start = max(
        130,
        bisect_left(tape.dates, date(2016, 2, 1)),
        bisect_left(tape.meta["dates"], tape.summary["first"]),
    )
    if end - start < 125:
        raise Problem("财报与价格的共同历史不足半年")
    funds = [
        dict(symbol=s, weight=20)
        for s in ("518880.SH", "513100.SH")
        if s in tape.index and tape.listing[tape.index[s]] < start
    ]
    sample = Mandate(
        name="财报时点复核",
        capital=100000,
        benchmark=None,
        start=tape.dates[start],
        end=tape.dates[end],
        fixed=funds,
        selector=dict(
            boards=["沪市主板", "深市主板", "创业板", "科创板"],
            factors=[
                dict(field=k, direction=CATALOG[k][1], weight=25)
                for k in ("pe_ttm", "roe_ttm", "cash_conversion", "q_sales_yoy")
            ],
            bounds=[
                dict(field="debt", maximum=60),
                dict(field="pe_ttm", scale="percentile", maximum=60),
            ],
            count=12,
        ),
    )
    full = simulate(sample, tape)
    if not any(c["screen"]["selected"] for c in full["cycles"]):
        raise Problem("财报核验样例没有可用样本")
    checks = []
    stream = tape.financial.filings
    tested = 0
    # Evenly spaced checkpoints are independent of performance and security survival.
    for i in np.linspace(start + 5, end - 5, 5, dtype=int):
        day = tape.dates[i]
        limited = past_only(tape, int(i))
        early = simulate(sample.model_copy(update={"end": day}), limited)
        if not all(r["ok"] for r in validate_prefix(full, early).values()):
            raise Problem(f"{day} 截断回放结果不一致")
        checks.append(day)
        picks = section(tape, int(i), sample).base
        if not len(picks):
            continue
        v = asof(tape, int(i), picks)
        raw = {k: calculate(v, k) for k in sorted(FINANCIAL)}
        for pos in np.linspace(0, len(picks) - 1, min(5, len(picks)), dtype=int):
            j = int(picks[pos])
            issuer = stream.rows[(stream.stock == j) & (stream.rows["known"] < stamp(day))]
            recent = max(issuer, key=lambda x: (x["period"], x["known"]), default=stream.rows[0])
            if recent.tobytes() != stream.rows[v.current[pos]].tobytes():
                raise Problem(f"{day} 逐股公告日期复核失败")
            for k, values in raw.items():
                q = Evidence(
                    fingerprint=tape.fingerprint, signal=day, symbol=tape.code(j, i), field=k
                )
                evidence = proof(q, tape)
                if clean(values[pos]) != evidence["value"] or any(
                    row["known"] >= day.isoformat()
                    for p in evidence["periods"]
                    for row in p["versions"]
                ):
                    raise Problem(f"{day} {q.symbol} {k} 因子取数不一致")
                tested += 1
    if not tested:
        raise Problem("没有可用于逐股比对的样本")
    return dict(
        run_id=full["run_id"],
        start=full["start"],
        end=full["end"],
        sessions=full["sessions"],
        cutoffs=checks,
        signals=len(full["cycles"]),
        fields=len(FINANCIAL),
        values_checked=tested,
    )
