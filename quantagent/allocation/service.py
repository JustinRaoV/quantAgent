"""Read-only research endpoints. Configurable trials and sealed, future-only observations."""

from __future__ import annotations

import hashlib
from datetime import date, timedelta

from pydantic import ValidationError

from ..db import Problem, audit, dump, now, save_setting, setting, today
from ..equity.broker import anniversary
from ..equity.service import Fingerprint, NoHistory
from ..equity.spec import Basket, Mandate
from ..types import Model
from .analysis import VERSION, WINDOWS, identity, run_window, series
from .design import BASE, CATALOG, NAMES, SHA, SYMBOLS, mandate


class Replay(Model):
    fingerprint: Fingerprint
    study: Mandate | Basket


class Comparison(Replay):
    control: Mandate | Basket | None = None


def desk(trials):
    job = trials.status()
    report = None
    issue = None
    try:
        tape = trials.library.market()
    except NoHistory:
        tape = None
    except Problem as exc:
        issue = str(exc)
        tape = None
    try:
        stored = trials.allocation_report()
        if stored:
            if stored.get("version") != VERSION or stored.get("protocol") != SHA:
                issue = "配置规则已更新，请重新运行对照研究"
            else:
                report = stored
    except (Problem, ValueError, KeyError, OSError):
        issue = "配置研究缓存校验未通过，请重算"
    return dict(
        job=job,
        error=issue,
        **templates(),
        reference=BASE,
        windows=WINDOWS,
        protocol=SHA,
        market=dict(
            fingerprint=tape.fingerprint,
            first=tape.summary["first"],
            last=tape.dates[-1],
            financial=bool(tape.financial is not None),
        )
        if tape
        else None,
        current=bool(tape and report and identity(tape) == report["id"]),
        report=report,
    )


def set_period(study, capital, start, end):
    try:
        return type(study)(
            **{
                **study.model_dump(),
                "capital": capital,
                "start": start,
                "end": end,
                "benchmark": None,
            }
        )
    except ValidationError as exc:
        raise Problem("所选组合的资金或起始日期与子策略约束不符") from exc


def compact(study, tape):
    try:
        details, run = run_window(tape, study, history=True)
    except ValidationError as exc:
        raise Problem("费用翻倍后的压力测试超出支持范围，请检查最低收费、佣金和滑点") from exc
    cycles = []
    for cycle in run.get("cycles", []):
        weights = [
            {k: t[k] for k in ("symbol", "weight", "reason")}
            for t in cycle["targets"]
            if t["weight"] > 0
        ]
        cycles.append(
            dict(
                signal=cycle["signal"],
                day=cycle["first"],
                buy_day=cycle.get("buy_day"),
                filled=cycle["filled"],
                skipped=cycle["skipped"],
                cost=float(cycle["cost"]),
                targets=weights,
                policy=cycle.get("policy"),
            )
        )
    return dict(
        study=study.model_dump(),
        result=details,
        path=series(run),
        calendar=[p["day"] for p in run["curve"]],
        cycles=cycles,
    )


def compare(study, tape, control=None):
    candidate = compact(study, tape)
    baseline = None
    error = None
    try:
        if control is None:
            control = mandate(CATALOG[BASE], study.start, study.end, capital=study.capital)
            if isinstance(study, Mandate):
                # Keep identical costs and participation constraints. Baseline remains monthly.
                control = control.model_copy(
                    update={
                        k: getattr(study, k)
                        for k in (
                            "fee_bps",
                            "min_fee",
                            "etf_fee_bps",
                            "etf_min_fee",
                            "slippage_bps",
                            "buy_gap_pct",
                            "participation_pct",
                        )
                    }
                )
        else:
            control = set_period(control, study.capital, study.start, study.end)
        baseline = compact(control, tape)
    except Problem as exc:
        error = str(exc)
    if baseline and baseline["calendar"] != candidate["calendar"]:
        raise Problem("对照交易日不一致")
    return dict(fingerprint=tape.fingerprint, candidate=candidate, baseline=baseline, issue=error)


PREFIX = "allocation-observation:"


def watches(c):
    entries = [
        read_watch(c, r[0][len(PREFIX) :])
        for r in c.execute("SELECT key FROM settings WHERE key GLOB 'allocation-observation:*'")
    ]
    return sorted(entries, key=lambda x: x["created"], reverse=True)


def read_watch(c, key):
    try:
        item = setting(c, PREFIX + key)
        if item and digest(item["parameters"]) == key and item["id"] == key and item["created"]:
            return item
    except (TypeError, KeyError, ValueError):
        pass
    raise Problem("观察方案已移除或参数校验失败")


def digest(params):
    return hashlib.sha256(dump(params).encode()).hexdigest()


def seal(c, study, tape):
    """Pin a future start after both wall time and the latest available history."""
    day = max(today(), tape.dates[-1])
    start = anniversary(day.replace(day=1), 1)
    params = dict(
        study=study.model_dump(),
        fingerprint=tape.fingerprint,
        version=VERSION,
        protocol=SHA,
        first=start,
        last=anniversary(start, 12) - timedelta(days=1),
    )
    key = digest(params)
    if setting(c, PREFIX + key):
        raise Problem("本期已保存相同的观察方案")
    item = dict(id=key, created=now(), parameters=params)
    save_setting(c, PREFIX + key, item)
    audit(c, "allocation.watch", dict(id=key))
    return item


def remove(c, key):
    read_watch(c, key)
    c.execute("DELETE FROM settings WHERE key=?", (PREFIX + key,))
    audit(c, "allocation.unwatch", dict(id=key))


def observe(item, tape):
    p = item["parameters"]
    if p["version"] != VERSION or p["protocol"] != SHA:
        raise Problem("观察期内算法版本有变，不能把两版结果合并")
    start = date.fromisoformat(p["first"])
    last = date.fromisoformat(p["last"])
    end = min(tape.dates[-1], last, today())
    if tape.before_or_on(end) - tape.before_or_on(start - timedelta(days=1)) < 2:
        return dict(waiting=True, start=start, through=tape.dates[-1])
    model = Basket if "sleeves" in p["study"] else Mandate
    original = model.model_validate(p["study"])
    study = set_period(original, original.capital, start, end)
    return dict(waiting=False, complete=end >= last, **compare(study, tape))


def templates():
    return dict(
        catalog=list(CATALOG.values()),
        templates={k: mandate(row, *WINDOWS["full"]).model_dump() for k, row in CATALOG.items()},
        names=NAMES,
        symbols=SYMBOLS,
    )


def mean_cash(curve):
    return round(
        sum(float((p["cash"] + p["receivable"]) / p["value"]) if p["value"] else 0 for p in curve)
        * 100
        / len(curve),
        5,
    )


def split_check(study: Basket, tape):
    """Descriptive two-strategy budget sensitivity. Re-size every order, including at the ends."""
    from .analysis import basic
    from .attribution import run_book

    if len(study.sleeves) != 2:
        raise Problem("请选两条策略来比较资金比例")
    weights = sorted({0, 20, 25, 50, 75, 80, 100, study.sleeves[0].weight}, reverse=True)
    rows = []
    for w in weights:
        item = dict(weight=float(w))
        try:
            if w == 0 or w == 100:
                rule = study.sleeves[0 if w else 1].study
                candidate = set_period(rule, study.capital, study.start, study.end)
            else:
                candidate = Basket(
                    name=study.name,
                    capital=study.capital,
                    start=study.start,
                    end=study.end,
                    benchmark=None,
                    sleeves=[
                        dict(study=s.study, weight=v)
                        for s, v in zip(study.sleeves, (w, 100 - w), strict=True)
                    ],
                )
            # Include the original benchmark in the result identity when the caller chose one.
            candidate = candidate.model_copy(update={"benchmark": study.benchmark})
            run = run_book(candidate, tape)
            curve = run["curve"]
            cash = mean_cash(curve)
            members = run.get("members")
            parts = (
                [mean_cash(m["curve"]) for m in members]
                if members
                else ([cash, None] if w == 100 else [None, cash])
            )
            item.update(
                **basic(run),
                run_id=run["run_id"],
                trades=run["stats"]["trade_count"],
                inactive=[
                    m["study"]["name"]
                    for m in run.get("members", [])
                    if not m["stats"]["trade_count"]
                ],
                cash=cash,
                cash_by_strategy=parts,
            )
        except Problem as exc:
            item.update(error=str(exc))
        except ValidationError:
            item.update(error="按此比例分配后，子策略不足一分钱")
        rows.append(item)
    return dict(fingerprint=tape.fingerprint, rows=rows)
