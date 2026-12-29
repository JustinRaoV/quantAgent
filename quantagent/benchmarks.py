"""Public reference markets, always separate from inventory, FX marks and tradable instruments."""

from __future__ import annotations

from datetime import date, datetime, timedelta
from decimal import Decimal as D
from typing import Literal
from urllib.parse import urlencode
from xml.etree.ElementTree import ParseError
from zoneinfo import ZoneInfo

from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException
from pydantic import Field, model_validator

from .db import now, today
from .funds import BOND_KEY, GOLD_KEY, bond_query, domestic_curve
from .market import BOND, ECB, GOLD, TREASURY, Unavailable, number
from .types import Day, Model

UST = "UST"
FX = "USDCNY"
COLUMNS = {
    UST: ["3 个月", "1 年", "2 年", "5 年", "10 年", "30 年"],
    BOND_KEY: ["3 个月", "1 年", "3 年", "5 年", "10 年", "30 年"],
    GOLD_KEY: ["Au99.99"],
    FX: ["美元兑人民币"],
}
FIELDS = ("BC_3MONTH", "BC_1YEAR", "BC_2YEAR", "BC_5YEAR", "BC_10YEAR", "BC_30YEAR")
US_SOURCE = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/TextView"


class Row(Model):
    day: Day
    values: list[D] = Field(min_length=1, max_length=6)


class Curve(Model):
    key: Literal["UST", "AU9999", "USDCNY", "CGB5Y"]
    fetched: datetime
    points: list[Row] = Field(min_length=2, max_length=1000)

    @model_validator(mode="after")
    def consistent(self):
        days = [r.day for r in self.points]
        if self.fetched.tzinfo is None:
            raise ValueError("参考行情缺少读取时区")
        zone = (
            "America/New_York"
            if self.key == UST
            else "Europe/Berlin"
            if self.key == FX
            else "Asia/Shanghai"
        )
        if days[-1] > self.fetched.astimezone(ZoneInfo(zone)).date():
            raise ValueError("参考行情晚于读取日期")
        if days != sorted(set(days)) or any(
            (b - a).days > 18 for a, b in zip(days, days[1:], strict=False)
        ):
            raise ValueError("参考行情日期冲突或中断")
        for p in self.points:
            if len(p.values) != len(COLUMNS[self.key]):
                raise ValueError("参考行情列数有变")
            for v in p.values:
                if not v.is_finite() or v.as_tuple().exponent < -8:
                    raise ValueError("参考数据精度异常")
                if self.key in (UST, BOND_KEY):
                    if not D(-5) <= v <= D(50):
                        raise ValueError("利率单位异常")
                elif not 0 < v <= 1000000:
                    raise ValueError("市场价格异常")
        return self

    @property
    def url(self):
        last = self.points[-1].day
        if self.key == UST:
            return (
                US_SOURCE
                + "?"
                + urlencode(
                    {
                        "type": "daily_treasury_yield_curve",
                        "field_tdr_date_value_month": last.strftime("%Y%m"),
                    }
                )
            )
        if self.key == GOLD_KEY:
            return (
                GOLD
                + "?"
                + urlencode(
                    {
                        "start_date": last - timedelta(days=23),
                        "end_date": last,
                        "inst_ids": "Au99.99",
                    }
                )
            )
        if self.key == BOND_KEY:
            return BOND + "?" + urlencode(bond_query(self.points[0].day, last))
        return ECB


def us_rates(provider, year, asof):
    xml = provider._get(
        TREASURY, {"data": "daily_treasury_yield_curve", "field_tdr_date_value": year}, raw=True
    )
    try:
        doc = ElementTree.fromstring(xml)
    except (ParseError, DefusedXmlException) as exc:
        raise Unavailable("美债收益率响应格式有变") from exc
    if doc.findtext("{*}title") != "DailyTreasuryYieldCurveRateData":
        raise Unavailable("未识别的美债收益率序列")
    data = {}
    for row in doc.findall("{*}entry/{*}content/{*}properties"):
        try:
            ts = datetime.fromisoformat(row.findtext("{*}NEW_DATE"))
        except (TypeError, ValueError) as exc:
            raise Unavailable("美债收益率日期缺失或有误") from exc
        day = ts.date()
        if ts.time() != datetime.min.time() or day.year != year or day > asof or day in data:
            raise Unavailable("美债收益率日期异常")
        data[day] = [number(row.findtext("{*}" + field)) for field in FIELDS]
    return data


def fetch(provider, key):
    end = today()
    if key == UST:
        end = datetime.now(ZoneInfo("America/New_York")).date()
        data = us_rates(provider, end.year, end)
        if len(data) < 250:
            data.update(us_rates(provider, end.year - 1, end))
        data = {day: v for day, v in data.items() if (end - day).days <= 366}
    elif key == FX:
        data = {}
        for row in provider.fetch("fx", currencies=["USD"]):
            day = date.fromisoformat(row["day"])
            if row["symbol"] != "FX.USD" or day in data:
                raise Unavailable("美元汇率日期或币种有误")
            data[day] = [number(row["price"], positive=True)]
    elif key == BOND_KEY:
        data = domestic_curve(provider, key, end - timedelta(days=364), end)
    elif key == GOLD_KEY:
        # SGE returns only 20 rows per page. 24 calendar days always contain <=18 weekdays.
        data = {}
        for start in range(0, 96, 24):
            last = end - timedelta(days=start)
            data.update(domestic_curve(provider, key, last - timedelta(days=23), last))
    else:
        raise Unavailable("没有对应的市场参考")
    minimum = 190 if key in (UST, BOND_KEY) else 38
    if len(data) < minimum or not 0 <= (end - max(data)).days <= 18:
        raise Unavailable("参考数据不完整或截止日过早")
    return Curve(
        key=key, points=[Row(day=d, values=v) for d, v in sorted(data.items())], fetched=now()
    )
