"""Authoritative journal. Replay validates every prefix, including backdated changes."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from decimal import ROUND_HALF_UP, Decimal, DefaultContext, getcontext
from typing import Any, get_args

from .db import Problem, audit, now, rows, single
from .types import Account, Currency, Entry, Instrument, Price

DefaultContext.prec = 44
getcontext().prec = 44
D = Decimal
ZERO = D(0)


def money(value: D, currency="CNY") -> D:
    return value.quantize(D(1) if currency == "JPY" else D("0.01"), rounding=ROUND_HALF_UP)


def account(c, item: Account):
    r = c.execute(
        "INSERT INTO accounts(name,currency,created) VALUES(?,?,?)",
        (item.name, item.currency, now()),
    )
    audit(c, "account.create", {"id": r.lastrowid})
    return r.lastrowid


def instrument(c, item: Instrument):
    c.execute(
        """INSERT INTO instruments(symbol,name,category,currency,maturity,created)
              VALUES(:symbol,:name,:category,:currency,:maturity,:created)""",
        item.model_dump(mode="json") | {"created": now()},
    )
    audit(c, "instrument.create", {"symbol": item.symbol})
    return item.symbol


def mark(c, item: Price, *, manual=True, url=None, fetched=None):
    if item.symbol.startswith("FX."):
        if item.symbol[3:] not in get_args(Currency) or item.symbol == "FX.CNY":
            raise Problem("请填写支持的外币汇率")
    else:
        single(c, "SELECT symbol FROM instruments WHERE symbol=?", (item.symbol,), "请先登记标的")
    day = item.day.isoformat()
    last = c.execute(
        """SELECT id,price,source FROM marks WHERE symbol=? AND day=? AND manual=?
                    AND voided IS NULL ORDER BY id DESC LIMIT 1""",
        (item.symbol, day, int(manual)),
    ).fetchone()
    if last and D(last["price"]) == item.price and last["source"] == item.source:
        return False
    c.execute(
        """INSERT INTO marks(symbol,day,price,source,manual,url,fetched)
              VALUES (?,?,?,?,?,?,?)""",
        (
            item.symbol,
            day,
            format(item.price, "f"),
            item.source,
            int(manual),
            url,
            fetched or datetime.now(UTC).isoformat(timespec="microseconds"),
        ),
    )
    if manual:
        audit(c, "price.add", {"symbol": item.symbol, "day": day})
    return True


def void_mark(c, key: int):
    r = c.execute(
        "UPDATE marks SET voided=? WHERE id=? AND voided IS NULL AND manual=1", (now(), key)
    )
    if not r.rowcount:
        raise Problem("仅可撤销有效的手动估值")
    audit(c, "price.void", {"id": key})


def add_entry(c, item: Entry, *, check=True) -> tuple[int, bool]:
    data = item.model_dump(mode="json")
    for key in ("quantity", "price", "cost", "amount", "fee", "received"):
        if data[key] is not None:
            data[key] = format(D(data[key]).normalize(), "f")
    row = c.execute(
        "SELECT * FROM entries WHERE account=? AND ref=?", (item.account, item.ref)
    ).fetchone()
    if row:
        if row["voided"] or any(row[k] != v for k, v in data.items()):
            raise Problem("同一账户的流水号已存在且内容不同或已撤销，请核对流水号。")
        return row["id"], False
    r = c.execute(
        """INSERT INTO entries(account,day,kind,symbol,amount,quantity,price,cost,
                    fee,destination,received,note,ref,created) VALUES(:account,:day,:kind,
                    :symbol,:amount,:quantity,:price,:cost,:fee,:destination,:received,:note,:ref,:created)""",
        data | {"created": now()},
    )
    if check:
        validate(c)
    audit(c, "entry.add", {"id": r.lastrowid})
    return r.lastrowid, True


def void_entry(c, key: int, reason: str):
    if not reason.strip():
        raise Problem("请写明撤销原因")
    result = c.execute(
        "UPDATE entries SET voided=?,void_reason=? WHERE id=? AND voided IS NULL",
        (now(), reason.strip(), key),
    )
    if not result.rowcount:
        raise Problem("流水不存在或此前已经撤销")
    validate(c)
    audit(c, "entry.void", {"id": key})


@dataclass
class Lot:
    quantity: D = ZERO
    basis: D | None = ZERO
    realized: D | None = ZERO
    income: D = ZERO


@dataclass
class Book:
    accounts: dict[int, dict]
    assets: dict[str, dict]
    cash: dict[int, D] = field(default_factory=lambda: defaultdict(Decimal))
    positions: dict[tuple[int, str], Lot] = field(default_factory=lambda: defaultdict(Lot))
    prices: dict[str, dict] = field(default_factory=dict)
    income: dict[int, D] = field(default_factory=lambda: defaultdict(Decimal))
    fees: dict[int, D] = field(default_factory=lambda: defaultdict(Decimal))

    @classmethod
    def load(cls, c):
        return cls(
            {a["id"]: a for a in rows(c, "SELECT * FROM accounts")},
            {a["symbol"]: a for a in rows(c, "SELECT * FROM instruments")},
        )

    def apply(self, e: dict) -> D:
        """Apply one ledger event. Return external flow in the account currency."""
        a, s, k, day = e["account"], e["symbol"], e["kind"], e["day"]
        cur = self.accounts[a]["currency"]
        amount, qty, fee, price = (D(e[key] or 0) for key in ("amount", "quantity", "fee", "price"))
        label = f"{day} · {self.accounts[a]['name']} · 流水 #{e['id']}"
        if s and cur != self.assets[s]["currency"]:
            raise Problem(f"{label} 的币种与 {s} 不符，请使用同币种账户。")
        if amount != money(amount, cur) or fee != money(fee, cur):
            raise Problem(f"{label} 金额超出币种精度")
        flow = ZERO
        self.fees[a] += fee
        self.cash[a] -= fee
        if k == "balance":
            self.cash[a] = amount
        elif k == "holding":
            lot = self.positions[a, s]
            lot.quantity = qty
            lot.basis = (
                money(qty * D(e["cost"]), cur) if e["cost"] is not None else (None if qty else ZERO)
            )
            lot.realized = None
        elif k in {"deposit", "withdraw"}:
            flow = amount if k == "deposit" else -amount
            self.cash[a] += flow
        elif k == "transfer":
            dest = e["destination"]
            to_currency = self.accounts[dest]["currency"]
            if cur != to_currency and e["received"] is None:
                raise Problem(f"{label} 跨币种转账须填写实际到账金额")
            received = D(e["received"]) if e["received"] is not None else amount
            if cur == to_currency and received != amount:
                raise Problem(f"{label} 同币种转账金额应相等，请单列费用")
            if received != money(received, to_currency):
                raise Problem(f"{label} 到账金额超出币种精度")
            self.cash[a] -= amount
            self.cash[dest] += received
        elif k == "fee":
            self.fees[a] += amount
            self.cash[a] -= amount
        elif k in {"interest", "dividend"}:
            self.cash[a] += amount
            self.income[a] += amount - fee
            if s:
                self.positions[a, s].income += amount - fee
        elif k == "split":
            lot = self.positions[a, s]
            if not lot.quantity:
                raise Problem(f"{label} 无可调整的持仓")
            lot.quantity = qty
            if self.prices.get(s, {}).get("day", "") < day:
                self.prices.pop(s, None)
        elif k in {"buy", "open", "sell"}:
            lot = self.positions[a, s]
            gross = money(qty * price, cur)
            if not gross or gross > D("99999999999999.99"):
                raise Problem(f"{label} 成交金额超出可记录范围")
            if k == "sell":
                if qty > lot.quantity:
                    raise Problem(f"{label} 超出可卖份额 {lot.quantity}")
                if lot.basis is None:
                    lot.realized = None
                else:
                    basis = (
                        lot.basis
                        if qty == lot.quantity
                        else money(lot.basis * qty / lot.quantity, cur)
                    )
                    lot.basis -= basis
                    if lot.realized is not None:
                        lot.realized += gross - fee - basis
                lot.quantity -= qty
                if not lot.quantity:
                    lot.basis = ZERO
                self.cash[a] += gross
            else:
                if k == "open":
                    if lot.quantity:
                        raise Problem(f"{label} 已有持仓，不能重复期初建仓")
                    flow = gross
                    lot.basis = None if e["cost"] is None else money(qty * D(e["cost"]), cur)
                else:
                    self.cash[a] -= gross
                    if lot.basis is not None:
                        lot.basis += gross + fee
                lot.quantity += qty
            old = self.prices.get(s)
            if not old or old["day"] < day or (old["day"] == day and old.get("entry_id")):
                self.prices[s] = {
                    "day": day,
                    "price": e["price"],
                    "symbol": s,
                    "source": "期初估值" if k == "open" else "成交价",
                    "entry_id": e["id"],
                    "fetched": e["created"],
                    "manual": 1,
                    "url": None,
                }
        else:
            raise Problem("未知的记账类型")
        if self.cash[a] < 0:
            raise Problem(
                f"{label} 现金不足，缺少 {abs(self.cash[a]):f} {cur}，请先检查入金和日期。"
            )
        return flow


def journal(c, end: date | None = None):
    sql = "SELECT * FROM entries WHERE voided IS NULL"
    return rows(
        c,
        sql + (" AND day<=?" if end else "") + " ORDER BY day,id",
        (end.isoformat(),) if end else (),
    )


def validate(c):
    book = Book.load(c)
    for e in journal(c):
        book.apply(e)


def price_history(c, end: date, symbols: set[str] | None = None):
    if symbols is not None and not symbols:
        return []
    params: list[Any] = [end.isoformat()]
    sql = "SELECT * FROM marks WHERE day<=? AND voided IS NULL"
    if symbols is not None:
        sql += f" AND symbol IN ({','.join('?' for _ in symbols)})"
        params.extend(sorted(symbols))
    # Last write wins within the same precedence. Manual quotes outrank imported ones.
    return rows(c, sql + " ORDER BY day,manual,id", params)
