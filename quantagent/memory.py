"""Confirmed preferences, source extracts and the decision journal."""

from __future__ import annotations

import json
import re
from datetime import datetime
from decimal import Decimal
from typing import Literal, Self

from pydantic import Field, HttpUrl, model_validator

from .analytics import ratio
from .db import TZ, Problem, audit, dump, now, rows, single, today
from .types import Day, Model, Symbol


class Note(Model):
    kind: Literal["preference", "decision", "evidence"]
    content: str = Field(min_length=1, max_length=3000)
    symbol: Symbol | None = None
    review: Day | None = None
    run_id: str | None = Field(None, max_length=64)
    url: HttpUrl | None = None
    source_day: Day | None = None

    @model_validator(mode="after")
    def check(self) -> Self:
        if self.review and self.kind != "decision":
            raise ValueError("仅决策需要复核日期")
        if self.kind == "evidence" and not self.source_day:
            raise ValueError("研究资料需要标注日期")
        if self.url and (self.url.username or self.url.password or self.url.scheme != "https"):
            raise ValueError("请填写无凭据的 HTTPS 链接")
        if self.source_day and self.source_day > today():
            raise ValueError("资料日期不能是未来")
        return self


def latest_mark(c, symbol):
    r = c.execute(
        """SELECT day,price,source FROM marks WHERE symbol=? AND day<=? AND voided IS NULL
                    ORDER BY day DESC,manual DESC,id DESC LIMIT 1""",
        (symbol, today().isoformat()),
    ).fetchone()
    return dict(r) if r else None


def create_note(c, item: Note, *, month=None, strategy_id="main", strategy_name=None):
    if item.symbol:
        single(c, "SELECT 1 FROM instruments WHERE symbol=?", (item.symbol,), "标的尚未登记")
    if item.run_id:
        single(
            c,
            "SELECT 1 FROM runs WHERE id=? AND state IN ('done','partial')",
            (item.run_id,),
            "请先完成相关研究",
        )
    context = {"url": str(item.url) if item.url else None, "source_day": item.source_day}
    if month:
        context.update(month=month, strategy_id=strategy_id, strategy_name=strategy_name)
    if item.symbol and item.kind == "decision":
        context["price_at_decision"] = latest_mark(c, item.symbol)
    r = c.execute(
        """INSERT INTO notes(kind,symbol,content,created,run_id,review,context)
                   VALUES(?,?,?,?,?,?,?)""",
        (
            item.kind,
            item.symbol,
            item.content,
            now(),
            item.run_id,
            item.review.isoformat() if item.review else None,
            dump(context),
        ),
    )
    audit(c, "note.add", {"id": r.lastrowid, "kind": item.kind})
    return r.lastrowid


def conclude(c, key: int, outcome: str):
    entry = single(
        c,
        "SELECT * FROM notes WHERE id=? AND archived IS NULL AND closed IS NULL AND kind='decision'",
        (key,),
        "没有待复核的决定",
    )
    context = json.loads(entry["context"])
    if entry["symbol"]:
        context["price_at_review"] = latest_mark(c, entry["symbol"])
    c.execute(
        "UPDATE notes SET outcome=?,closed=?,context=? WHERE id=?",
        (outcome, now(), dump(context), key),
    )
    audit(c, "note.review", {"id": key})


def forget(c, key: int):
    if not c.execute(
        "UPDATE notes SET archived=? WHERE id=? AND archived IS NULL", (now(), key)
    ).rowcount:
        raise Problem("找不到有效的记录")
    audit(c, "note.archive", {"id": key})


def active_notes(c):
    data = rows(c, "SELECT * FROM notes WHERE archived IS NULL ORDER BY created DESC,id DESC")
    for n in data:
        context = json.loads(n["context"])
        start = context.get("price_at_decision")
        if start:
            end = context.get("price_at_review") if n["closed"] else latest_mark(c, n["symbol"])
            if end and end["day"] > start["day"]:
                context["latest"] = end
                context["price_change"] = ratio(
                    Decimal(end["price"]) - Decimal(start["price"]), Decimal(start["price"])
                )
        n["context"] = context
        n["due"] = bool(n["review"] and n["review"] <= today().isoformat() and not n["closed"])
    return data


def recall(c, symbols: list[str], question: str, limit=10, *, strategy_id=None):
    """No embeddings or outbound search. Prefer linked symbols and explicit matching terms."""
    terms = set(re.findall(r"[a-zA-Z0-9.]{2,}|[\u4e00-\u9fff]{2}", question.lower()))
    candidates = []
    for n in active_notes(c):
        if (
            strategy_id
            and n["context"].get("month")
            and n["context"].get("strategy_id", "main") != strategy_id
        ):
            continue
        match = n["symbol"] and n["symbol"] in symbols
        if n["symbol"] and symbols and not match and not n["due"]:
            continue
        if n["kind"] == "archive" and not match:
            continue
        if n["kind"] == "evidence" and n["symbol"] and not match:
            continue
        rank = 5 * int(bool(match)) + 5 * int(n["due"]) + 3 * int(n["kind"] == "preference")
        if n["context"].get("month") and re.search("调仓|再平衡|复盘|上月", question):
            rank += 5
        rank += min(4, sum(t in n["content"].lower() for t in terms))
        candidates.append((rank, n))
    return [n for _, n in sorted(candidates, key=lambda pair: -pair[0])[:limit]]


def note_date(n):
    return (
        n["context"].get("source_day")
        or datetime.fromisoformat(n["created"]).astimezone(TZ).date().isoformat()
    )
