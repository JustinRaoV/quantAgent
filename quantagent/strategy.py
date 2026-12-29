"""Named strategies share ledger observations, never ownership of a position or cash slice."""

from __future__ import annotations

import hashlib
from datetime import date, timedelta
from decimal import Decimal as D
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import Field, model_validator

from .db import Problem, audit, dump, now, save_setting, setting, today
from .ledger import Book, add_entry, journal, mark, money, validate
from .types import (
    Amount,
    Cash,
    Day,
    Entry,
    Model,
    Name,
    Pct,
    Price,
    Symbol,
    Unit,
)

GOLD = "CIB.GOLD"
BUCKETS = {
    "nasdaq": "纳斯达克 ETF",
    "gold": "京东黄金",
    "treasury": "美债 ETF",
    "dividend": "红利低波 ETF",
}
Bucket = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_-]{0,31}$")]
StrategyId = Annotated[str, Field(pattern=r"^(main|[a-f0-9]{32})$")]
Provider = Literal["cinda", "guojin", "ths", "cib", "other"]
PROVIDERS = {
    "cinda": "信达证券 · 同花顺",
    "guojin": "国金证券",
    "ths": "同花顺 · 其他券商",
    "cib": "京东黄金 · 兴业银行",
    "other": "手动账本",
}


class Terms(Model):
    lot: Unit | None = None
    fee_bps: Pct = D(0)
    min_fee: Cash = D(0)


class Route(Terms):
    bucket: Bucket
    symbol: Symbol
    account: int = Field(gt=0, le=2**53)
    min_buy: Cash = D(0)

    @model_validator(mode="after")
    def verify(self) -> Self:
        if self.symbol != GOLD:
            if self.symbol.endswith((".SH", ".SZ")):
                if self.lot is not None and self.lot != 100:
                    raise ValueError("沪深 ETF 按整手 100 份测算")
                self.lot = D(100)
            if self.lot is not None and self.lot != self.lot.to_integral_value():
                raise ValueError("证券交易单位应为整数")
        return self


class Channel(Model):
    account: int = Field(gt=0, le=2**53)
    provider: Provider
    cash_pct: Pct = D(100)


class Target(Model):
    key: Bucket
    label: Name
    weight: Pct = Field(gt=0)
    kind: Literal["etf", "deposit"] = "etf"

    @property
    def us_treasury(self):
        return self.key == "treasury" or "美债" in self.label or "美国国债" in self.label


def classic_targets():
    return [
        Target(key=k, label=v, weight=25, kind="deposit" if k == "gold" else "etf")
        for k, v in BUCKETS.items()
    ]


def within_asset_band(value: D, target: D, nav: D, threshold: D) -> bool:
    """Compare the target in cents; opening a missing holding is always eligible."""
    return bool(value and target and abs(target - value) * 100 < nav * threshold)


class Strategy(Model):
    id: StrategyId = "main"
    name: Name = "四类资产等权"
    mode: Literal["rebalance", "band", "buy_only"] = "rebalance"
    band_pct: Pct = Field(default=D(5), gt=0)
    band_scope: Literal["all", "asset"] = Field(default="all", exclude_if=lambda v: v == "all")
    targets: list[Target] = Field(default_factory=classic_targets, min_length=1, max_length=12)
    archived: bool = False
    version: int = Field(default=0, ge=0)

    capital: Amount = D(100000)
    day_of_month: int = Field(1, ge=1, le=28)
    enabled: bool = True
    update_quotes: bool = False
    channels: list[Channel] = Field(default_factory=list, max_length=50)
    routes: list[Route] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def distinct(self) -> Self:
        if self.band_scope == "asset" and self.mode != "band":
            raise ValueError("仅阈值再平衡可按单项检查")
        if self.archived and self.enabled:
            raise ValueError("归档策略须先暂停")
        if sum(t.weight for t in self.targets) != 100:
            raise ValueError("各项目标权重合计须为 100%")
        targets = {x.key: x for x in self.targets}
        if len(targets) != len(self.targets) or len({x.label for x in self.targets}) != len(
            targets
        ):
            raise ValueError("配置项标识和名称不能重复")
        if "cash" in targets or sum(t.kind == "deposit" for t in self.targets) > 1:
            raise ValueError("现金为保留标识，积存金只能设置一项")
        ids = [x.account for x in self.channels]
        if len(set(ids)) != len(ids):
            raise ValueError("同一账户只能纳入一次")
        assigned = {}
        seen = set()
        for r in self.routes:
            target = targets.get(r.bucket)
            if target is None:
                raise ValueError("请把标的绑定到本策略的配置项")
            if (target.kind == "deposit") != (r.symbol == GOLD):
                raise ValueError("兴业积存金和场内 ETF 的交易单位不同，请重新选择品种")
            if r.account not in ids:
                raise ValueError("请先选择参与调仓的账户")
            if (r.account, r.symbol) in seen:
                raise ValueError("请勿重复绑定同一账户的同一标的")
            seen.add((r.account, r.symbol))
            if assigned.setdefault(r.symbol, r.bucket) != r.bucket:
                raise ValueError("一个代码不能同时计入多类资产")
        return self


def suffix(strategy_id):
    """Preserve the original keys of the first strategy and its frozen decisions."""
    return "" if strategy_id == "main" else ":" + strategy_id


def strategy(c, strategy_id="main"):
    data = setting(c, "strategy" + suffix(strategy_id))
    if data is None and strategy_id != "main":
        raise Problem("没有找到这条策略")
    # Older books can lack individual fields. Preserve their original defaults.
    # Without a saved plan, provide only a disabled editor draft. Never write
    # this to settings, expose it in the library or schedule it.
    if data is None:
        return Strategy(
            name="我的计划",
            enabled=False,
            targets=[
                Target(key="fund_a", label="资产 A", kind="etf", weight=50),
                Target(key="fund_b", label="资产 B", kind="etf", weight=50),
            ],
        )
    result = Strategy.model_validate(data)
    if result.id != strategy_id:
        raise Problem("策略记录不一致，请核对备份")
    return result


def strategies(c):
    main = [strategy(c)] if setting(c, "strategy") is not None else []
    return main + [
        strategy(c, row[0][9:])
        for row in c.execute("SELECT key FROM settings WHERE key GLOB 'strategy:*' ORDER BY rowid")
    ]


def validate_sharing(config, others):
    used = {ch.account: ch.cash_pct for ch in config.channels}
    owned = {(r.account, r.symbol) for r in config.routes}
    providers = {ch.account: ch.provider for ch in config.channels}
    for other in others:
        if other.id == config.id:
            continue
        if other.name.casefold() == config.name.casefold():
            raise Problem("策略名称已使用，请换一个名称")
        for ch in other.channels:
            if ch.account not in used:
                continue
            if providers[ch.account] != ch.provider:
                raise Problem("同一账户不能绑定多个机构")
            if config.enabled and other.enabled:
                used[ch.account] += ch.cash_pct
                if used[ch.account] > 100:
                    raise Problem(
                        f"与「{other.name}」共用账户的现金比例合计超过 100%，请分配额度或暂停其他策略"
                    )
        if config.enabled and other.enabled:
            for r in other.routes:
                if (r.account, r.symbol) in owned:
                    raise Problem(f"同一账户的 {r.symbol} 已由「{other.name}」使用，不能重复启用")


def check_target(target: Target, symbol: str):
    # Common look-alikes are not a substitute for checking the actual benchmark.
    if symbol == "501300.SH":
        raise Problem("501300 是美元债 LOF，不能作为 ETF 加入策略")
    if target.us_treasury and symbol in {
        "511010.SH",
        "511020.SH",
        "511130.SH",
        "511160.SH",
        "513500.SH",
        "513100.SH",
        "513850.SH",
        "159577.SZ",
        "512890.SH",
        "518880.SH",
    }:
        raise Problem("该代码与美国国债目标不符。若要改用人民币国债，请另设境内国债目标")


def configure(c, config: Strategy, *, creating=False):
    # Direct callers also edit model instances. Validate again at the write boundary.
    submitted = config
    config = Strategy.model_validate(config.model_dump())
    others = strategies(c)
    previous = next((s for s in others if s.id == config.id), None)
    if previous is None and config.id == "main" and not creating:
        previous = strategy(c)
    if (previous is None) != creating or config.version != (previous.version if previous else 0):
        raise Problem("策略已有新版本，请重新打开配置")
    validate_sharing(config, others)
    book = Book.load(c)
    for ch in config.channels:
        if ch.account not in book.accounts:
            raise Problem("找不到参与账户")
        if ch.provider == "cib" and book.accounts[ch.account]["currency"] != "CNY":
            raise Problem("兴业积存金账户应以人民币计价")
    for r in config.routes:
        asset = book.assets.get(r.symbol)
        target = next(t for t in config.targets if t.key == r.bucket)
        check_target(target, r.symbol)
        if not asset or asset["currency"] != book.accounts[r.account]["currency"]:
            raise Problem("请将标的与同币种账户匹配")
        if (r.symbol.endswith((".SH", ".SZ")) and asset["currency"] != "CNY") or (
            r.symbol.endswith(".US") and asset["currency"] != "USD"
        ):
            raise Problem("沪深标的应以人民币计价，美股标的应以美元计价，请核对可交易市场")
        if asset["category"] != ("gold" if r.symbol == GOLD else "etf"):
            raise Problem("请使用 ETF 或指定的兴业黄金产品")
        channel = next(x for x in config.channels if x.account == r.account)
        if (channel.provider == "cib") != (r.symbol == GOLD):
            raise Problem("京东黄金需要单独的兴业账户")
    old = (
        {(r.account, r.symbol) for r in previous.routes} if previous and previous.enabled else set()
    )
    current = {(r.account, r.symbol) for r in config.routes}
    excluded = old - current
    if excluded:
        for e in journal(c):
            book.apply(e)
        if any(book.positions[key].quantity for key in excluded):
            raise Problem("账户仍有已映射持仓，请先核对余额，不能直接移除")
    participants = [s for s in others if s.enabled and s.id != config.id] + [config]
    for ch in config.channels:
        if len({r.symbol for s in participants for r in s.routes if r.account == ch.account}) > 50:
            raise Problem("单个账户一次最多核对 50 个标的")
    config.version += 1
    save_setting(c, "strategy" + suffix(config.id), config.model_dump())
    for ch in config.channels:
        save_setting(c, f"provider:{ch.account}", ch.provider)
    audit(c, "strategy.save", config.model_dump())
    submitted.version = config.version
    return config


class Balance(Model):
    symbol: Symbol
    quantity: D = Field(ge=0, le=10**12, decimal_places=8)
    available: D = Field(ge=0, le=10**12, decimal_places=8)
    price: Unit | None = None
    cost: Unit | None = None
    ask: Unit | None = None
    quote_id: int | None = Field(None, gt=0, le=2**53)

    @model_validator(mode="after")
    def check(self) -> Self:
        if self.quote_id and (not self.price or self.symbol == GOLD):
            raise ValueError("沿用同日报价需要证券报价及其来源")
        if self.available > self.quantity:
            raise ValueError("可卖份额不能超过总持有份额")
        if self.symbol != GOLD and self.ask:
            raise ValueError("仅黄金支持单列买入价")
        if self.symbol == GOLD and self.ask and (not self.price or self.ask < self.price):
            raise ValueError("黄金买入价不能低于可赎回价，请确认报价方向")
        return self


def statement_scope(configs, selected_id="main"):
    """Reconcile a shared account once. Ignore unselected drafts."""
    channels, routes = {}, {}
    for config in configs:
        if config.archived or not (config.enabled or config.id == selected_id):
            continue
        for ch in config.channels:
            channels[ch.account] = ch
        for r in config.routes:
            routes.setdefault((r.account, r.symbol), r)
    return list(channels.values()), list(routes.values())


class Statement(Model):
    strategy_id: StrategyId = "main"
    account: int = Field(gt=0, le=2**53)
    day: Day
    cash: Cash
    available_cash: Cash
    positions: list[Balance] = Field(max_length=50)
    confirm: str | None = Field(None, pattern=r"^[a-f0-9]{64}$")
    source: Literal["manual", "paste", "vision", "xtquant"] = "manual"

    @model_validator(mode="after")
    def check(self) -> Self:
        if self.available_cash > self.cash:
            raise ValueError("参与调仓的可用现金不能超过账户现金")
        if len({p.symbol for p in self.positions}) != len(self.positions):
            raise ValueError("持仓代码重复")
        return self


def statement(c, item: Statement):
    """Confirm one provider statement. Changes never imply that a trade filled."""
    configs = strategies(c)
    channels, routes = statement_scope(configs, item.strategy_id)
    channel = next((x for x in channels if x.account == item.account), None)
    if not channel:
        raise Problem("该账户未纳入月度计划")
    if item.source == "xtquant" and (item.day != today() or channel.provider == "cib"):
        raise Problem("MiniQMT 表只用于当日证券持仓核对")
    mapped = {x.symbol for x in routes if x.account == item.account}
    if mapped != {p.symbol for p in item.positions}:
        raise Problem("请逐项核对本账户的全部策略标的，无持仓时明确填 0")
    book = Book.load(c)
    a = item.account
    prev = setting(c, f"checked:{a}")
    stamp = item.day.isoformat()
    if prev and prev["day"] > stamp:
        raise Problem("对账日期早于最近一次核对")
    existing = False
    for e in journal(c):
        if a in (e["account"], e["destination"]):
            existing = True
            if e["day"] > stamp:
                raise Problem("不能以旧对账单覆盖之后的流水")
        book.apply(e)
    if any(
        money(value, book.accounts[a]["currency"]) != value
        for value in (item.cash, item.available_cash)
    ):
        raise Problem("账户金额精度不正确")
    changes = []
    if book.cash[a] != item.cash:
        changes.append({"symbol": None, "old": book.cash[a], "new": item.cash})
    for p in item.positions:
        if p.quote_id:
            quote = c.execute(
                """SELECT id,price FROM marks WHERE symbol=? AND day=? AND voided IS NULL
                       ORDER BY manual DESC,id DESC LIMIT 1""",
                (p.symbol, stamp),
            ).fetchone()
            if not quote or quote["id"] != p.quote_id or D(quote["price"]) != p.price:
                raise Problem(f"{p.symbol} 同日报价已变化，请重新核对")
        if p.symbol.endswith((".SH", ".SZ", ".HK")) and (
            p.quantity != int(p.quantity) or p.available != int(p.available)
        ):
            raise Problem("场内 ETF 持有份额应为整数")
        if p.quantity != book.positions[a, p.symbol].quantity:
            if p.quantity and not p.price:
                raise Problem(f"请填写 {p.symbol} 的对账估值单价")
            changes.append(
                {"symbol": p.symbol, "old": book.positions[a, p.symbol].quantity, "new": p.quantity}
            )
    opening = not existing and prev is None
    payload = item.model_dump(exclude={"confirm"})
    receipt = hashlib.sha256(
        dump(
            [payload, revision(c, a), prev, changes, [(s.id, s.version) for s in configs]]
        ).encode()
    ).hexdigest()
    if item.confirm and item.confirm != receipt:
        raise Problem("持仓、账户或输入已变化，请重新打开核对表确认差异")
    if changes and not opening and not item.confirm:
        return {"saved": False, "changes": changes, "token": receipt}
    if opening and item.cash:
        add_entry(
            c,
            Entry(
                account=a,
                day=item.day,
                amount=item.cash,
                kind="deposit",
                ref="opening:" + uuid4().hex,
                note="对账期初现金",
            ),
            check=False,
        )
    changed = {x["symbol"] for x in changes}
    if not opening and None in changed:
        adjust(c, a, stamp, amount=item.cash)
    for p in item.positions:
        if p.price is not None and not p.quote_id:
            mark(
                c,
                Price(
                    symbol=p.symbol,
                    price=p.price,
                    day=item.day,
                    source=PROVIDERS[channel.provider]
                    + (" · 赎回价" if p.symbol == GOLD else " · 核对价")
                    + {
                        "manual": " · 手填",
                        "paste": " · 表格或文本",
                        "vision": " · 截图",
                        "xtquant": " · MiniQMT 表及手填报价",
                    }[item.source],
                ),
            )
        if p.symbol in changed:
            if opening:
                add_entry(
                    c,
                    Entry(
                        account=a,
                        day=item.day,
                        kind="open",
                        symbol=p.symbol,
                        quantity=p.quantity,
                        cost=p.cost,
                        price=p.price,
                        ref="opening:" + uuid4().hex,
                        note="期初对账",
                    ),
                    check=False,
                )
            else:
                adjust(c, a, stamp, position=p)
    validate(c)
    data = payload
    data.update({"checked_at": now(), "provider": channel.provider, "revision": revision(c, a)})
    save_setting(c, f"checked:{a}", data)
    audit(
        c,
        "statement.initial" if opening else "statement.check",
        {"account": a, "day": stamp, "changes": changes, "source": item.source},
    )
    return {"saved": True, "changes": changes, "opening": opening}


def adjust(c, a, day, amount=None, position=None):
    """Unknown intervening cash flows break the return series. Do not invent trades."""

    def dec(x):
        return format(x, "f") if x is not None else None

    c.execute(
        """INSERT INTO entries(account,day,kind,symbol,amount,quantity,price,cost,fee,note,ref,created)
                 VALUES (?,?,?,?,?,?,?,?,'0','按对账单更正，期间资金流未知',?,?)""",
        (
            a,
            day,
            "balance" if position is None else "holding",
            position.symbol if position else None,
            dec(amount),
            dec(position.quantity) if position else None,
            dec(position.price) if position else None,
            dec(position.cost) if position else None,
            uuid4().hex,
            now(),
        ),
    )


def revision(c, account_id):
    row = c.execute(
        """SELECT ifnull(max(id),0),count(voided) FROM entries WHERE account=? OR destination=?""",
        (account_id, account_id),
    ).fetchone()
    return list(row)


def checked(c, config, asof=None):
    return channel_checks(c, config.channels, config.routes, asof)


def channel_checks(c, channels, routes, asof=None):
    asof = asof or today()
    result = {}
    for ch in channels:
        state = setting(c, f"checked:{ch.account}")
        status = "pending"
        if state:
            date_checked = date.fromisoformat(state["day"])
            required = {r.symbol for r in routes if r.account == ch.account}
            observed = {r["symbol"] for r in state["positions"]}
            if not required.issubset(observed) or state.get("provider") != ch.provider:
                status = "pending"
            elif state["revision"] != revision(c, ch.account):
                status = "changed"
            elif (
                date_checked > asof
                or date_checked.month != asof.month
                or (asof - date_checked) > timedelta(days=5)
            ):
                status = "stale"
            else:
                status = "confirmed"
        result[ch.account] = {"status": status, "statement": state, "provider": ch.provider}
    return result
