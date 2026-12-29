"""Read-only ETF sources. Never execute data scripts or infer an index from a ticker name."""

from __future__ import annotations

import json
import re
from datetime import date, datetime, timedelta
from decimal import Decimal as D
from urllib.parse import urlencode

from bs4 import BeautifulSoup
from pydantic import Field, model_validator

from .db import TZ, now, today
from .market import BOND, FUND, GOLD, NET_WORTH, QUOTE, VALUE, Unavailable, number
from .rebalance import ListedCode
from .types import Day, Model, Name, Pct, Unit

# The keys match 跟踪标的 in the verified fund profile, never partial name matches.
# Each entry also checks the upstream index name to catch code changes.
INDICES = {
    "纳斯达克100指数": ("NDX", "纳指100"),
    "标准普尔500指数": ("SP500", "标普500"),
    "标普500指数": ("SP500", "标普500"),
    "中证红利低波动指数": ("CSIH30269", "红利低波"),
    "中证红利指数": ("SH000922", "中证红利"),
    "上证红利指数": ("SH000015", "上证红利"),
    "沪深300指数": ("SH000300", "沪深300"),
    "中证500指数": ("SH000905", "中证500"),
    "中证1000指数": ("SH000852", "中证1000"),
    "创业板指数(价格)": ("SZ399006", "创业板"),
    "创业板指数": ("SZ399006", "创业板"),
    "上证科创板50成份指数": ("SH000688", "科创50"),
    "上证50指数": ("SH000016", "上证50"),
    "上证180指数": ("SH000010", "上证180"),
    "中证主要消费指数": ("SH000932", "主要消费"),
    "中证银行指数": ("SZ399986", "中证银行"),
    "中证医疗指数": ("SZ399989", "中证医疗"),
    "中证白酒指数": ("SZ399997", "中证白酒"),
    "恒生科技指数": ("HKHSTECH", "恒生科技"),
    "恒生指数": ("HKHSI", "恒生指数"),
    "恒生中国企业指数": ("HKHSCEI", "国企指数"),
    "法兰克福DAX指数": ("GDAXI", "德国DAX"),
    "中证全指证券公司指数": ("SZ399975", "证券公司"),
    "深证100指数": ("SZ399330", "深证100"),
    "深证成份指数": ("SZ399001", "深证成指"),
    "中证军工指数": ("SZ399967", "中证军工"),
    "中证全指信息技术指数": ("SH000993", "全指信息"),
    "中证新能源车指数": ("SZ399417", "新能源车"),
}
GOLD_KEY = "AU9999"
BOND_KEY = "CGB5Y"
SPECIAL = {"黄金9999": GOLD_KEY, "上证5年期国债指数": BOND_KEY}
VALUE_PAGE = "https://danjuanfunds.com/djmodule/value-center"
FACTSHEET = (
    "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/"
)
CSI_SHEETS = {
    "CSIH30269": "H30269",
    "SH000300": "000300",
    "SH000905": "000905",
    "SH000016": "000016",
    "SH000688": "000688",
    "SH000922": "000922",
    "SH000015": "000015",
    "SH000852": "000852",
    BOND_KEY: "H00140",
}


class Observation(Model):
    day: Day
    value: Unit


class NetWorth(Model):
    symbol: ListedCode
    values: list[Observation] = Field(min_length=1, max_length=12000)
    fetched: datetime
    unpaired: list[Day] = Field(default_factory=list, max_length=12000)

    @model_validator(mode="after")
    def valid(self):
        days = [p.day for p in self.values]
        if (
            days != sorted(set(days))
            or self.fetched.tzinfo is None
            or set(self.unpaired).difference(days)
        ):
            raise ValueError("净值日期冲突或时间无效")
        return self


def local_day(ms):
    if (
        isinstance(ms, bool)
        or not isinstance(ms, int)
        or not 500_000_000_000 <= ms <= 5_000_000_000_000
    ):
        raise Unavailable("未识别的时间戳")
    stamp = datetime.fromtimestamp(ms / 1000, TZ)
    if stamp.hour or stamp.minute or stamp.second or stamp.microsecond or stamp.date() > today():
        raise Unavailable("数据日期异常")
    return stamp.date()


def net_worth(provider, symbol, *, rights=None, since=None):
    series, rows = nav_observations(provider, symbol)
    if rights is not None:
        verify_rights(series.values, rows, rights, since or series.values[0].day)
    return series


def nav_observations(provider, symbol):
    """Only read the exact JSON array and ticker literals. Ignore all executable code."""
    text = provider._get(f"{NET_WORTH}/{symbol[:6]}.js", raw=True)
    ids = re.findall(r'var\s+fS_code\s*=\s*"([0-9]{6})"\s*;', text)
    markers = list(re.finditer(r"var\s+Data_netWorthTrend\s*=\s*", text))
    if (
        ids != [symbol[:6]]
        or len(markers) != 1
        or not re.search(r"var\s+ishb\s*=\s*false\s*;", text)
    ):
        raise Unavailable("单位净值来源的代码或产品类型无法核对")
    rows, end = json.JSONDecoder(parse_float=D).raw_decode(text, markers[0].end())
    if not text[end:].lstrip().startswith(";") or not isinstance(rows, list) or len(rows) > 12000:
        raise Unavailable("净值序列格式变更")

    def unit(value):
        # Some old rows encode a published NAV like 3.6129 as 3.6128999999999998.
        raw = number(value, positive=True)
        normalized = raw.quantize(D("0.00000001"))
        if abs(raw - normalized) > D("0.000000000001"):
            raise Unavailable("净值精度超出可核对范围")
        return normalized.normalize()

    values = [Observation(day=local_day(r["x"]), value=unit(r["y"])) for r in rows]
    series = NetWorth(
        symbol=symbol, values=values, fetched=now(), unpaired=unpaired_days(values, rows)
    )
    return series, rows


def unpaired_days(values, rows):
    """Retain raw observations but don't compare a suspect unmarked NAV with exchange prices."""
    result = []
    for i, (p, row) in enumerate(zip(values, rows, strict=True)):
        if not i or row.get("unitMoney") or row.get("equityReturn") is None:
            continue
        growth = (p.value / values[i - 1].value - 1) * 100
        if abs(growth - number(row["equityReturn"])) > D(".10"):
            result.append(p.day)
    return result


def verify_rights(values, rows, rights, since):
    """Check the distribution table against the ticker's dated NAV series before adjusting.

    A valid page title alone does not guarantee that its event table belongs to this fund.
    Marker text is used for the date and type only. Never infer a cash payment from returns.
    """
    dividends, splits = rights
    start, end = max(since, values[0].day), values[-1].day
    cash = {d.ex: d.cash for d in dividends if start <= d.ex <= end}
    ratios = {d.day: d.ratio for d in splits if start <= d.day <= end}
    if len(cash) != sum(start <= d.ex <= end for d in dividends) or len(ratios) != sum(
        start <= d.day <= end for d in splits
    ):
        raise Unavailable("分红或折算日期重复")
    pending = cash.keys() | ratios.keys()
    for i, (point, row) in enumerate(zip(values, rows, strict=True)):
        day = point.day
        if day < start:
            continue
        marker = row.get("unitMoney")
        if not isinstance(marker, str):
            raise Unavailable("基金净值缺少权益标记列")
        if not marker and day not in pending:
            continue
        if (
            marker
            and (("分红" in marker) != (day in cash) or ("拆分" in marker) != (day in ratios))
            or day not in pending
            or not i
        ):
            raise Unavailable(f"{day} 权益记录与单位净值标记不符，请重新核对")
        expected = (point.value * ratios.get(day, D(1)) + cash.get(day, D(0))) / values[
            i - 1
        ].value - 1
        # NAV and conversion ratios are rounded, and certain conversions discard fractional
        # units. Allow up to ten basis points for a marked conversion only. A cash payment
        # must reconcile to the daily return rounded to two decimal percentage points.
        tolerance = D(".10") if day in ratios else D(".0051")
        # Older records sometimes omit the marker. Then the published return must
        # independently distinguish the adjusted return from the unadjusted one.
        if (
            not marker
            and abs(100 * (point.value / values[i - 1].value - 1) - number(row["equityReturn"]))
            <= tolerance
        ):
            raise Unavailable(f"{day} 权益标记缺失且无法核实分配")
        if abs(100 * expected - number(row["equityReturn"])) > tolerance:
            raise Unavailable(f"{day} 分红金额或折算比例与净值涨幅不符")
        pending.remove(day)
    if pending:
        raise Unavailable("权益发生日缺少对应净值")


class Profile(Model):
    symbol: ListedCode
    full: str = Field(min_length=1, max_length=180)
    kind: Name
    tracker: str = Field(default="", max_length=140)
    manager: str = Field(default="", max_length=120)
    established: str | None = None
    fee: Pct | None = None
    custody: Pct | None = None
    size: Unit | None = None
    size_day: Day | None = None
    fetched: datetime

    @property
    def index(self):
        return SPECIAL.get(self.tracker) or INDICES.get(self.tracker, (None, None))[0]


def profile(provider, symbol):
    row = provider.fetch("profile", {"symbol": symbol, "category": "etf"})[0]
    m = row["content"]

    def percent(key):
        match = re.fullmatch(r"(\d+(?:\.\d+)?)%（每年）", m.get(key, ""))
        return number(match[1]) if match else None

    founded = re.match(r"(\d{4})年(\d{2})月(\d{2})日", m.get("成立日期/规模", ""))
    assets = re.match(
        r"([\d,.]+)亿元（截止至：(\d{4})年(\d{2})月(\d{2})日）", m.get("净资产规模", "")
    )
    size = number(assets[1].replace(",", "")) if assets else None
    tracker = m.get("跟踪标的", "").replace("（", "(").replace("）", ")").replace(" ", "")
    return Profile(
        symbol=symbol,
        full=m["基金全称"],
        kind=m["基金类型"],
        tracker=tracker if tracker not in {"无", "--", "该基金无跟踪标的"} else "",
        manager=m.get("基金管理人", ""),
        established=date.fromisoformat("-".join(founded.groups())).isoformat() if founded else None,
        fee=percent("管理费率"),
        custody=percent("托管费率"),
        size=size or None,
        size_day="-".join(assets.groups()[1:]) if size else None,
        fetched=now(),
    )


TRADING_NOTICE = re.compile(r"停复牌|停牌|复牌|终止上市|清算")
SUBSCRIPTION_NOTICE = re.compile(
    r"(暂停|恢复|限制|限额|调整).*(申购|赎回|申赎)|(申购|赎回|申赎).*(暂停|恢复|限制|限额)"
)
DIVIDEND_NOTICE = re.compile(r"分红|收益分配|派息|除息")


def notice_topic(title):
    if TRADING_NOTICE.search(title):
        if "溢价" in title:
            return "溢价及停复牌相关公告"
        return "停复牌相关公告" if "牌" in title else "上市与清算相关公告"
    if "溢价" in title:
        return "基金公司发布溢价风险提示" if "风险" in title else "折溢价相关公告"
    if SUBSCRIPTION_NOTICE.search(title):
        return "申购赎回安排公告"
    if DIVIDEND_NOTICE.search(title):
        return "基金分红相关公告"
    return None


class Notice(Model):
    day: Day
    title: str = Field(min_length=1, max_length=160)
    code: str = Field(pattern=r"^AN\d{10,30}$")


class Bulletin(Model):
    symbol: ListedCode
    items: list[Notice] = Field(max_length=8)
    fetched: datetime

    @model_validator(mode="after")
    def unique(self):
        if len({v.code for v in self.items}) != len(self.items):
            raise ValueError("公告标识重复")
        # A temporary suspension notice and a routine risk notice can share a date.
        self.items.sort(key=lambda v: (v.day, bool(TRADING_NOTICE.search(v.title))), reverse=True)
        return self


def bulletins(provider, symbol):
    rows = provider.fetch("announcements", {"category": "etf", "symbol": symbol})
    return Bulletin(
        symbol=symbol,
        items=[
            Notice(
                day=r["day"], title=r["title"], code=r["url"].split("/")[-1].removesuffix(".html")
            )
            for r in rows[:8]
        ],
        fetched=now(),
    )


class Snapshot(Model):
    symbol: ListedCode
    at: datetime
    price: Unit
    previous: Unit
    open: Unit
    high: Unit
    low: Unit
    amount: Unit
    lots: Unit
    iopv: Unit | None = None
    fetched: datetime

    @model_validator(mode="after")
    def consistent(self):
        if (
            not self.at.tzinfo
            or not self.fetched.tzinfo
            or self.at > self.fetched + timedelta(minutes=2)
        ):
            raise ValueError("快照日期无效")
        if not self.low <= min(self.open, self.price) <= max(self.open, self.price) <= self.high:
            raise ValueError("快照价格区间不符")
        if not (
            self.low * (self.lots - 1) * 100 <= self.amount + 1
            and self.amount - 1 <= self.high * (self.lots + 1) * 100
        ):
            raise ValueError("快照成交额与价格及成交量不一致")
        return self


def feed_code(symbol):
    return symbol[-2:].lower() + symbol[:6]


def get_snapshot(provider, symbol):
    key = feed_code(symbol)
    text = provider._get(QUOTE, {"q": key}, raw=True)
    match = re.fullmatch(r"v_" + key + r'="([^"\r\n]+)";', text.strip())
    if not match:
        raise Unavailable("行情快照证券代码不符")
    raw = match[1].split("~")
    if len(raw) < 83 or raw[2] != symbol[:6] or raw[61] != "ETF" or raw[82] != "CNY":
        raise Unavailable("非人民币 ETF 报价或行情字段有变化")

    def pick(i):
        return number(raw[i], positive=True)

    price = pick(3)
    record = raw[35].split("/")
    if len(record) != 3 or number(record[0]) != price or number(record[1]) != pick(6):
        raise Unavailable("行情价格或成交量未通过复核")
    stamp = datetime.strptime(raw[30], "%Y%m%d%H%M%S").replace(tzinfo=TZ)
    iopv = None
    if raw[78] and raw[77] and raw[78] != "--" and raw[77] != "--":
        indicator = number(raw[78])
        if indicator > 0 and abs(100 * (price / indicator - 1) - number(raw[77])) <= D("0.0051"):
            iopv = indicator
    return Snapshot(
        symbol=symbol,
        at=stamp,
        price=price,
        previous=pick(4),
        open=pick(5),
        high=pick(33),
        low=pick(34),
        amount=number(record[2], positive=True),
        lots=pick(6),
        iopv=iopv,
        fetched=now(),
    )


class Reference(Model):
    key: str = Field(pattern=r"^[A-Z0-9]{2,18}$")
    day: Day
    fetched: datetime
    pe: Unit | None = None
    pb: Unit | None = None
    pe_rank: Pct | None = None
    pb_rank: Pct | None = None
    dividend: Pct | None = None
    gold: Unit | None = None
    five: Unit | None = None
    ten: Unit | None = None

    @model_validator(mode="after")
    def consistent(self):
        if (self.gold is not None) != (self.key == GOLD_KEY):
            raise ValueError("金价与来源不一致")
        if any((v is not None) != (self.key == BOND_KEY) for v in (self.five, self.ten)):
            raise ValueError("国债期限或来源不一致")
        if self.key in (GOLD_KEY, BOND_KEY) and any(
            v is not None for v in (self.pe, self.pb, self.pe_rank, self.pb_rank, self.dividend)
        ):
            raise ValueError("黄金和国债没有权益估值")
        if (self.pe_rank is not None and self.pe is None) or (
            self.pb_rank is not None and self.pb is None
        ):
            raise ValueError("估值分位缺少同一口径的估值")
        return self

    @property
    def url(self):
        if self.key == GOLD_KEY:
            return GOLD + "?" + urlencode({"start_date": self.day, "end_date": self.day})
        if self.key == BOND_KEY:
            return BOND + "?" + urlencode(bond_query(self.day, self.day))
        return VALUE_PAGE


class Multiples(Model):
    key: str = Field(pattern=r"^[A-Z0-9]{2,18}$")
    pe: list[Observation] = Field(max_length=5000)
    pb: list[Observation] = Field(max_length=5000)
    fetched: datetime

    @model_validator(mode="after")
    def ordered(self):
        for field in (self.pe, self.pb):
            days = [it.day for it in field]
            if not days or days != sorted(set(days)):
                raise ValueError("指数估值时间有误")
        return self


def index_value(data, key):
    if data["result_code"] != 0:
        raise Unavailable("指数估值暂不可用")
    expected = dict(INDICES.values())[key]
    matches = [row for row in data["data"]["items"] if row["index_code"] == key]
    if len(matches) != 1 or matches[0]["name"] != expected:
        raise Unavailable("指数名称与代码不一致")
    item = matches[0]
    day = local_day(item["ts"])
    if item["date"] != day.strftime("%m-%d"):
        raise Unavailable("估值日期未通过复核")

    def read(k):
        return number(item[k]) if item.get(k) is not None else None

    def percentage(k):
        value = read(k)
        return value * 100 if value is not None else None

    pe, pb = read("pe"), read("pb")
    return Reference(
        key=key,
        day=day,
        fetched=now(),
        pe=pe if pe and pe > 0 else None,
        pb=pb if pb and pb > 0 else None,
        pe_rank=percentage("pe_percentile") if pe and pe > 0 else None,
        pb_rank=percentage("pb_percentile") if pb and pb > 0 else None,
        dividend=percentage("yeild"),
    )


def value_history(provider, ref):
    def series(k):
        data = provider._get(f"{VALUE}/{k}_history/{ref.key}", {"day": "all"})
        if data["result_code"] != 0:
            raise Unavailable("估值历史缺失")
        rows = data["data"][f"index_eva_{k}_growths"]
        if not isinstance(rows, list) or not 2 <= len(rows) <= 5000:
            raise Unavailable("估值历史长度异常")
        values = []
        for row in rows:
            day = local_day(row["ts"])
            if row[k] is not None and number(row[k]) > 0:
                values.append(Observation(day=day, value=number(row[k])))
        if not values or values[-1].day != ref.day or values[-1].value != getattr(ref, k):
            raise Unavailable("估值末值与指数快照不符，请稍后重试")
        return values

    return Multiples(key=ref.key, pe=series("pe"), pb=series("pb"), fetched=now())


def bond_query(first, last):
    return {"startDate": first, "endDate": last, "gjqx": 0, "qxId": "hzsylqx", "locale": "cn_ZH"}


def domestic_curve(provider, key, start, end):
    is_gold = key == GOLD_KEY
    if not is_gold and key != BOND_KEY:
        raise Unavailable("未识别的参照指标")
    text = (
        provider._get(GOLD, {"start_date": start, "end_date": end, "inst_ids": "Au99.99"}, raw=True)
        if is_gold
        else provider._get(BOND, bond_query(start, end), raw=True)
    )
    doc = BeautifulSoup(text, "html.parser")
    rows = [[e.get_text(strip=True) for e in r.select("th,td")] for r in doc.select("tr")]
    check = (
        ["日期", "合约", "开盘价", "最高价", "最低价", "收盘价"]
        if is_gold
        else ["曲线名称", "日期", "3月", "6月", "1年", "3年", "5年", "7年", "10年", "30年"]
    )
    if not any(r[: len(check)] == check for r in rows):
        raise Unavailable("市场参照表结构变化")
    result = {}
    for row in rows:
        if is_gold and len(row) >= 6 and row[1] == "Au99.99" and row[5] not in {"-", ""}:
            values = [number(row[5], positive=True)]
            day = date.fromisoformat(row[0])
        elif not is_gold and len(row) == 10 and row[0] == "中债国债收益率曲线":
            values = [number(row[i]) for i in (2, 4, 5, 6, 8, 9)]
            day = date.fromisoformat(row[1])
        else:
            continue
        if start <= day <= end:
            if day in result:
                raise Unavailable("市场参照日期冲突")
            result[day] = values
    if not result:
        raise Unavailable("近期没有可用的参考数据")
    return result


def special_value(provider, key):
    end = today()
    rows = domestic_curve(provider, key, end - timedelta(days=18), end)
    day = max(rows)
    latest = rows[day]
    fields = {"gold": latest[0]} if key == GOLD_KEY else {"five": latest[3], "ten": latest[4]}
    return Reference(key=key, day=day, fetched=now(), **fields)


class Holding(Model):
    code: str = Field(min_length=1, max_length=20, pattern=r"^[0-9A-Za-z][0-9A-Za-z. -]*$")
    name: Name
    weight: Pct


class Disclosure(Model):
    symbol: ListedCode
    day: Day
    stocks: list[Holding] = Field(min_length=1, max_length=10)
    fetched: datetime

    @model_validator(mode="after")
    def consistent(self):
        if (self.day.month, self.day.day) not in ((3, 31), (6, 30), (9, 30), (12, 31)):
            raise ValueError("报告期未能核实")
        if len({s.code for s in self.stocks}) != len(self.stocks):
            raise ValueError("重仓股列表有重复代码")
        if sum(s.weight for s in self.stocks) > D("100.05"):
            raise ValueError("持仓占比异常")
        self.stocks.sort(key=lambda s: s.weight, reverse=True)
        return self


def disclosure(provider, symbol):
    doc = provider.fetch("holdings", {"symbol": symbol, "category": "etf"})[0]
    if doc["symbol"] != symbol:
        raise Unavailable("持仓报告与基金代码不一致")
    return Disclosure(symbol=symbol, day=doc["day"], stocks=doc["content"]["stocks"], fetched=now())


def stock_fund(profile):
    return bool(profile and "股票" in profile.kind and profile.index not in {GOLD_KEY, BOND_KEY})


def disclosure_group(day, reports):
    """One report date only. Blank cells are outside this excerpt, not necessarily unheld."""
    funds = []
    rows = {}
    for i, (name, report) in enumerate(reports):
        if report.day != day:
            raise ValueError("报告期不同，不能合并比较")
        funds.append(
            dict(
                name=name,
                symbol=report.symbol,
                total=sum(s.weight for s in report.stocks),
                count=len(report.stocks),
                fetched=report.fetched,
                url=f"{FUND}/ccmx_{report.symbol[:6]}.html",
            )
        )
        for stock in report.stocks:
            key = (stock.code, stock.name)
            rows.setdefault(key, [None] * len(reports))[i] = stock.weight
    table = []
    for (code, name), weights in rows.items():
        values = [x for x in weights if x is not None]
        shared = len(values) == len(funds) and len(funds) > 1
        table.append(
            dict(
                code=code,
                name=name,
                weights=weights,
                count=len(values),
                common=min(values) if shared else None,
            )
        )
    table.sort(
        key=lambda x: (-x["count"], -sum(v for v in x["weights"] if v is not None), x["code"])
    )
    common = [r["common"] for r in table if r["common"] is not None]
    return dict(
        day=day,
        funds=funds,
        rows=table,
        shared=len(common),
        weight=sum(common, D(0)) if len(funds) > 1 else None,
    )
