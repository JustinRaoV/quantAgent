"""Bounded, read-only public data sources. Never accept a URL from a model."""

from __future__ import annotations

import hashlib
import json
import re
import time
from datetime import UTC, date, datetime
from decimal import Decimal as D
from urllib.parse import urlsplit

import httpx
from bs4 import BeautifulSoup
from defusedxml import ElementTree

from . import __version__
from .db import Problem, audit, dump, today
from .ledger import mark
from .types import Price

TENCENT = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
SINA = "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData"
NAV = "https://api.fund.eastmoney.com/f10/lsjz"
ECB = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml"
ANN = "https://np-anotice-stock.eastmoney.com/api/security/ann"
REPORT = "https://datacenter-web.eastmoney.com/api/data/v1/get"
FUND = "https://fundf10.eastmoney.com"
DIRECTORY = "https://fund.eastmoney.com/js/fundcode_search.js"
QUOTE = "https://qt.gtimg.cn/"
VALUE = "https://danjuanfunds.com/djapi/index_eva"
NET_WORTH = "https://fund.eastmoney.com/pingzhongdata"
BOND = "https://yield.chinabond.com.cn/cbweb-pbc-web/pbc/historyQuery"
GOLD = "https://www.sge.com.cn/sjzx/quotation_daily_new"
TREASURY = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates/pages/xml"
ALLOWED = {
    urlsplit(url).netloc
    for url in (
        TENCENT,
        SINA,
        NAV,
        ECB,
        ANN,
        REPORT,
        FUND,
        DIRECTORY,
        QUOTE,
        VALUE,
        NET_WORTH,
        BOND,
        GOLD,
        TREASURY,
        "https://finance.sina.com.cn/realstock/company/",
    )
}


class Unavailable(Problem):
    pass


def number(raw, *, positive=False):
    if not re.fullmatch(r"-?\d{1,20}(?:\.\d{1,18})?", str(raw)):
        raise Unavailable("数据源返回无效数值")
    x = D(str(raw))
    if positive and x <= 0:
        raise Unavailable("数据源未提供有效正价格")
    return x


def clean(raw, limit=160):
    if not isinstance(raw, str):
        raise Unavailable("资料格式不符合预期")
    return re.sub(r"\s+", " ", raw).strip()[:limit]


def ticker(asset):
    s = asset["symbol"]
    if asset["category"] == "fund" and re.fullmatch(r"\d{6}\.OF", s):
        return "of" + s[:6]
    if asset["category"] in ("etf", "stock"):
        if re.fullmatch(r"\d{6}\.(SH|SZ)", s):
            return s[-2:].lower() + s[:6]
        if re.fullmatch(r"\d{5}\.HK", s):
            return "hk" + s[:5]
        if re.fullmatch(r"[A-Z]{1,7}\.US", s):
            return "us" + s[:-3]
    return None


def supports(asset, kind):
    key = ticker(asset)
    if not key:
        return False
    if kind == "quotes":
        return True
    if kind in ("financials", "announcements"):
        return key.startswith(("sh", "sz")) and (
            asset["category"] == "stock" or (kind == "announcements" and asset["category"] == "etf")
        )
    if kind in ("profile", "holdings"):
        return key.startswith(("sh", "sz", "of")) and asset["category"] in ("etf", "fund")
    return False


def dated(raw):
    iso = raw[:10]
    return date.fromisoformat(iso) if re.fullmatch(r"\d{4}-\d{2}-\d{2}", iso) else None


def observation(symbol, day, price, source, url):
    return {
        "symbol": symbol,
        "day": day.isoformat(),
        "price": format(number(price, positive=True), "f"),
        "source": source,
        "url": url,
    }


def _observations(symbol, pairs, source, url):
    prices = {}
    for raw, value in pairs:
        day = dated(raw)
        if not day:
            raise Unavailable("报价日期异常")
        if day > today():
            continue
        point = observation(symbol, day, value, source, url)
        if day in prices and point != prices[day]:
            raise Unavailable("同一交易日有冲突报价")
        prices[day] = point
    if not prices:
        raise Unavailable("暂无有效历史价格")
    return [prices[k] for k in sorted(prices)]


class PublicData:
    def __init__(self, transport=None):
        self.transport = transport
        self._directory = None

    def _get(self, url, params=None, *, raw=False):
        if urlsplit(url).scheme != "https" or urlsplit(url).netloc not in ALLOWED:
            raise Unavailable("不支持的数据来源")
        headers = {
            "User-Agent": f"Mozilla/5.0 (compatible; QuantAgent/{__version__}; personal research)"
        }
        if "eastmoney.com" in url:
            headers["Referer"] = "https://fund.eastmoney.com/"
        with httpx.Client(
            headers=headers,
            timeout=httpx.Timeout(9, connect=5),
            transport=self.transport,
            trust_env=False,
            follow_redirects=False,
        ) as client:
            with client.stream("GET", url, params=params) as r:
                r.raise_for_status()
                data = bytearray()
                for chunk in r.iter_bytes(chunk_size=32768):
                    data.extend(chunk)
                    if len(data) > (8_000_000 if url == DIRECTORY else 2_000_000):
                        raise Unavailable("响应过大")
                if raw:
                    return data.decode("gb18030" if url == QUOTE else "utf-8-sig")
                return json.loads(data, parse_float=D)

    def fund_search(self, query):
        """Fetch the same public catalogue for every user. No keywords or account leave this machine."""
        if not self._directory or time.monotonic() - self._directory[0] > 3600:
            try:
                text = self._get(DIRECTORY, raw=True).strip()
                if not text.startswith("var r = "):
                    raise ValueError
                # Parse only the expected array shape. Never evaluate downloaded code.
                items = json.loads(text.removeprefix("var r = ").removesuffix(";"))
                entries = {}
                for row in items:
                    if not isinstance(row, list) or len(row) < 4:
                        raise ValueError
                    code, label, kind = clean(row[0], 20), clean(row[2], 60), clean(row[3], 60)
                    if not re.fullmatch(r"(?:15|5[0-9])[0-9]{4}", code):
                        continue
                    if "ETF" not in label.upper() or "联接" in label or "连接" in label:
                        continue
                    symbol = code + (".SH" if code.startswith("5") else ".SZ")
                    entries[symbol] = {"symbol": symbol, "name": label, "kind": kind}
                if not entries:
                    raise ValueError
                self._directory = (
                    time.monotonic(),
                    datetime.now(UTC).isoformat(timespec="seconds"),
                    entries,
                )
            except (ValueError, TypeError, httpx.HTTPError, LookupError) as exc:
                raise Unavailable("公开基金目录暂时不可用，请按机构资料手填代码") from exc
        _, fetched, entries = self._directory
        term = query.upper().replace(" ", "")
        aliases = {
            "纳斯达克": ["纳斯达克", "纳指", "NASDAQ"],
            "美债": ["美债", "美国国债", "美国债券", "美国政府债"],
            "红利低波": ["红利低波", "低波红利", "红利低波动"],
        }
        terms = aliases.get(term, [term])
        found = [
            row
            for _, row in sorted(entries.items())
            if any(t in row["name"].upper() or t in row["symbol"] for t in terms)
        ]
        return {
            "items": found[:50],
            "total": len(found),
            "fetched": fetched,
            "source": "天天基金 · 基金简称目录",
            "url": DIRECTORY,
        }

    def fetch(self, kind, asset=None, currencies=()):
        try:
            if kind == "fx":
                records = self._fx(currencies)
            elif not asset or not supports(asset, kind):
                raise Unavailable("此代码或资产类别暂无对应在线数据源，可手工补录")
            else:
                fetchers = {
                    "quotes": self._quotes,
                    "financials": self._financials,
                    "announcements": self._announcements,
                    "profile": self._profile,
                    "holdings": self._holdings,
                }
                records = fetchers[kind](asset)
            if not records:
                raise Unavailable("数据源未返回可核对的记录")
            return records
        except Unavailable:
            raise
        except httpx.HTTPStatusError as exc:
            raise Unavailable(f"数据源 HTTP {exc.response.status_code}，未更新") from exc
        except httpx.HTTPError as exc:
            raise Unavailable("行情或资料服务暂时不可达") from exc
        except (
            LookupError,
            ValueError,
            TypeError,
            ArithmeticError,
            AttributeError,
            ElementTree.ParseError,
        ) as exc:
            raise Unavailable("数据源格式异常，未采用本次结果") from exc

    def _quotes(self, asset):
        symbol = asset["symbol"]
        key = ticker(asset)
        if key.startswith("of"):
            code = key[2:]
            data = self._get(NAV, {"fundCode": code, "pageIndex": 1, "pageSize": 20})["Data"]
            if data.get("SYType") or data.get("FundType") in ("005", "006"):
                raise Unavailable("该产品可能按每万份收益展示，不能用作单位净值，请按对账单记录。")
            pairs = [(r["FSRQ"], r["DWJZ"]) for r in data["LSJZList"]]
            return _observations(symbol, pairs, "天天基金 · 单位净值", f"{FUND}/jjjz_{code}.html")

        def bars(k):
            return self._get(TENCENT, {"param": f"{k},day,,,250,"})["data"][k]

        result = bars(key)
        if key.startswith("us"):
            full = result["qt"][key][2]
            if not re.fullmatch(re.escape(key[2:]) + r"\.[A-Z]{1,4}", full):
                raise Unavailable("美股交易市场标识无法核对")
            key = "us" + full
            result = bars(key)
        identifier = result.get("qt", {}).get(key)
        if identifier and identifier[2].split(".")[0] != key[2:].split(".")[0]:
            raise Unavailable("返回的证券代码不一致")
        prices = []
        for row in result["day"]:
            close = number(row[2], positive=True)
            if not number(row[4]) <= close <= number(row[3]):
                raise Unavailable("日线价格超出高低范围")
            prices.append((row[0], close))
        return _observations(
            symbol, prices, "腾讯证券 · 未复权日线", f"{TENCENT}?param={key},day,,,250,"
        )

    def _fx(self, currencies):
        xml = ElementTree.fromstring(self._get(ECB, raw=True))
        result = []
        for node in xml.findall(".//{*}Cube[@time]"):
            day = dated(node.get("time"))
            if not day or day > today():
                continue
            values = {r.get("currency"): number(r.get("rate"), positive=True) for r in node}
            values["EUR"] = D(1)
            for cur in currencies:
                if cur in values and cur != "CNY":
                    rate = (values["CNY"] / values[cur]).quantize(D("0.00000001"))
                    result.append(
                        observation(
                            "FX." + cur, day, format(rate, "f"), "欧洲央行 · 参考交叉汇率", ECB
                        )
                    )
        return sorted(result, key=lambda r: r["day"])

    def _financials(self, asset):
        s = asset["symbol"]
        code = s[:6]
        data = self._get(
            REPORT,
            {
                "reportName": "RPT_LICO_FN_CPD",
                "columns": "ALL",
                "sortColumns": "REPORTDATE",
                "sortTypes": -1,
                "pageSize": 8,
                "filter": f'(SECURITY_CODE="{code}")',
            },
        )
        source = f"https://emweb.eastmoney.com/PC_HSF10/NewFinanceAnalysis/Index?code={s[-2:]}{code}&type=web"
        reports = []
        for r in data["result"]["data"]:
            if r["SECUCODE"] != s:
                raise Unavailable("财报代码不符")
            published = dated(r["NOTICE_DATE"])
            period = dated(r["REPORTDATE"])
            if not published or not period or not period <= published <= today():
                continue
            values = {
                k: number(r[k]) if r.get(k) is not None else None
                for k in (
                    "TOTAL_OPERATE_INCOME",
                    "PARENT_NETPROFIT",
                    "YSTZ",
                    "SJLTZ",
                    "WEIGHTAVG_ROE",
                    "MGJYXJJE",
                    "BASIC_EPS",
                )
            }
            if values["TOTAL_OPERATE_INCOME"] is None and values["PARENT_NETPROFIT"] is None:
                continue
            reports.append(
                {
                    "symbol": s,
                    "kind": "financials",
                    "day": published.isoformat(),
                    "source": "东方财富 · 业绩报表",
                    "title": f"{clean(r['SECURITY_NAME_ABBR'])} · {period} 累计业绩",
                    "url": source,
                    "content": values | {"period": period.isoformat()},
                }
            )
        return reports

    def _announcements(self, asset):
        s = asset["symbol"]
        section = "FUND" if asset["category"] == "etf" else "A"
        data = self._get(
            ANN,
            {"sr": -1, "page_size": 8, "page_index": 1, "ann_type": section, "stock_list": s[:6]},
        )
        announcements = []
        for r in data["data"]["list"]:
            published = dated(r["notice_date"])
            code = r["art_code"]
            if not published or published > today() or not re.fullmatch(r"AN\d{10,30}", code):
                continue
            if not any(sec.get("stock_code") == s[:6] for sec in r["codes"]):
                continue
            announcements.append(
                {
                    "symbol": s,
                    "kind": "announcements",
                    "day": published.isoformat(),
                    "title": clean(r["title"]),
                    "content": {
                        "category": [clean(t["column_name"]) for t in r.get("columns", [])]
                    },
                    "source": "东方财富 · 公告索引",
                    "url": f"https://data.eastmoney.com/notices/detail/{s[:6]}/{code}.html",
                }
            )
        return announcements

    def _profile(self, asset):
        s = asset["symbol"]
        url = f"{FUND}/jbgk_{s[:6]}.html"
        html = BeautifulSoup(self._get(url, raw=True), "html.parser")
        fields = {}
        for h in html.select("tr th"):
            name = h.get_text(strip=True)
            value = h.find_next("td")
            if (
                name
                in {
                    "基金代码",
                    "基金全称",
                    "基金简称",
                    "基金类型",
                    "管理费率",
                    "托管费率",
                    "销售服务费率",
                    "基金经理人",
                    "跟踪标的",
                    "业绩比较基准",
                    "净资产规模",
                    "成立日期/规模",
                    "基金管理人",
                }
                and value
            ):
                fields[name] = clean(
                    value.get_text(strip=True).split("份额规模")[0]
                    if name == "净资产规模"
                    else value.get_text(strip=True),
                    140,
                )
        if not fields["基金代码"].startswith(s[:6]):
            raise Unavailable("基金资料代码不符")
        return [
            {
                "symbol": s,
                "kind": "profile",
                "day": today().isoformat(),
                "title": fields["基金全称"],
                "content": fields,
                "url": url,
                "source": "天天基金 · 基本概况（查阅日）",
            }
        ]

    def _holdings(self, asset):
        s = asset["symbol"]
        data = self._get(
            FUND + "/FundArchivesDatas.aspx",
            {"type": "jjcc", "code": s[:6], "topline": 10},
            raw=True,
        )
        html = BeautifulSoup(data, "html.parser")
        box = html.select_one(".boxitem")
        if not box or not box.select_one(f"h4 a[href$='/{s[:6]}.html']"):
            raise Unavailable("暂无可核验的持仓披露")
        period = dated(box.select_one("h4 font").get_text(strip=True))
        if not period or period > today():
            raise Unavailable("基金报告期异常")
        headers = [h.get_text(strip=True) for h in box.select("thead th")]
        stocks = []
        for row in box.select("tbody tr")[:10]:
            values = [x.get_text(strip=True) for x in row.select("td")]
            item = dict(zip(headers, values, strict=True))
            weight = item["占净值比例"]
            if not weight.endswith("%"):
                raise Unavailable("重仓股占比缺失，未更新本次披露")
            pct = number(weight[:-1])
            if not 0 <= pct <= 100:
                raise Unavailable("持仓比例异常")
            stocks.append(
                {
                    "code": clean(item["股票代码"], 20),
                    "name": clean(item["股票名称"], 40),
                    "weight": pct,
                }
            )
        if not stocks:
            raise Unavailable("没有可核对的股票持仓披露")
        return [
            {
                "symbol": s,
                "kind": "holdings",
                "day": period.isoformat(),
                "title": f"{period} 报告期 · 股票持仓节选",
                "content": {"stocks": stocks},
                "url": f"{FUND}/ccmx_{s[:6]}.html",
                "source": "天天基金 · 持仓明细",
            }
        ]


def persist(c, kind, data):
    """Commit a fully validated provider response without modifying the journal."""
    added = 0
    fetched = datetime.now(UTC).isoformat(timespec="microseconds")
    for row in data:
        if kind in ("quotes", "fx"):
            item = Price.model_validate({k: row[k] for k in Price.model_fields})
            added += int(mark(c, item, manual=False, url=row["url"], fetched=fetched))
        else:
            ref = hashlib.sha256(dump(row).encode()).hexdigest()
            added += c.execute(
                """INSERT INTO documents(symbol,kind,day,title,content,url,source,fetched,ref)
                                 VALUES(:symbol,:kind,:day,:title,:content,:url,:source,:fetched,:ref)
                                 ON CONFLICT(ref) DO NOTHING""",
                row | {"content": dump(row["content"]), "fetched": fetched, "ref": ref},
            ).rowcount
    if added:
        audit(c, "market." + kind, {"rows": added, "symbol": data[0]["symbol"]})
    return added
