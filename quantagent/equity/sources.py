"""Only public, fixed HTTPS sources. Never deserialize bundle Python objects or extract paths."""

from __future__ import annotations

import hashlib
import json
import re
import tarfile
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlencode

import httpx

from .. import exchange
from ..db import Problem, today
from .notices import notice_url
from .placements import PLACEMENTS

CDN = "https://bundle.assets.ricequant.com/bundles_v4/rqbundle_{}.tar.bz2"
SZ_CLOSE_DATES = ("2015-07-17", "2016-12-07")


def close_request(day):
    return {**exchange.sz_volume_request(date.fromisoformat(day)), "TABKEY": "tab1"}


LINKS = {
    "米筐日级回测数据说明": "https://github.com/ricequant/rqalpha/blob/master/docs/source/intro/install.rst",
    "沪市终止上市": "https://www.sse.com.cn/assortment/stock/list/delisting/",
    "深市终止上市": "https://www.szse.cn/market/stock/suspend/index.html",
    "沪市股票目录": exchange.SOURCES["沪市股票"],
    "深市股票目录": "https://www.szse.cn/market/product/stock/list/index.html",
    "沪市 ETF": exchange.SOURCES["沪市 ETF"],
    "深市 ETF": exchange.SOURCES["深市 ETF"],
    "配股实施资料": "https://data.eastmoney.com/xg/pg/",
    "分红送转实施资料": "https://data.eastmoney.com/yjfp/",
    **{
        f"深交所收盘价 · {d}": exchange.SZSE + "?" + urlencode(close_request(d))
        for d in SZ_CLOSE_DATES
    },
    **{f"待核 · {c} {day}": notice_url(t[3]) for (c, day), t in PLACEMENTS.items() if t[1] is None},
}
ACCEPT = {
    "stocks.h5": 3_000_000_000,
    "funds.h5": 1_000_000_000,
    "dividends.h5": 40_000_000,
    "split_factor.h5": 32_000_000,
    "suspended_days.h5": 45_000_000,
    "st_stock_days.h5": 45_000_000,
    "trading_dates.npy": 256_000,
    "share_transformation.json": 2_000_000,
}


def closed(session, step):
    rows = []
    for category in ("1", "8"):
        data = exchange.paged_sse(
            session,
            exchange.SSE,
            dict(
                STOCK_TYPE=category,
                REG_PROVINCE="",
                CSRC_CODE="",
                STOCK_CODE="",
                sqlId="COMMON_SSE_CP_GPJCTPZ_GPLB_GP_L",
                COMPANY_STATUS="3",
                type="inParams",
            ),
            step,
        )
        for item in data:
            if item["STATE_CODE"] != "3" or item["STOCK_TYPE"] != category:
                raise Problem("沪市退市分类校验失败")
            rows.append(
                exchange.instrument(
                    item["A_STOCK_CODE"],
                    item["COMPANY_ABBR"],
                    item["LIST_DATE"],
                    "沪市主板" if category == "1" else "科创板",
                    r"60\d{4}" if category == "1" else r"68\d{4}",
                    "SH",
                    exit=exchange.listed(item["DELIST_DATE"]),
                )
            )
    step()
    sheet = exchange.worksheet(
        exchange.read_source(
            session,
            exchange.SZSE,
            dict(
                SHOWTYPE="xlsx",
                CATALOGID="1793_ssgs",
                TABKEY="tab2",
            ),
        )
    )
    if sheet[0][:4] != ["证券代码", "证券简称", "上市日期", "终止上市日期"]:
        raise Problem("深市终止上市表头有变化")
    for code, name, listed, end, *_ in sheet[1:]:
        if code.startswith("2"):
            continue
        rows.append(
            exchange.instrument(
                code,
                name,
                listed,
                "创业板" if code.startswith("30") else "深市主板",
                r"(00|30)\d{4}",
                "SZ",
                exit=exchange.listed(end),
            )
        )
    return rows


def listings(step):
    with exchange.client() as client:
        entries = exchange.mainland_listings(client, step, b_shares=False)
        retired = closed(client, step)
    if len(entries) < 6000 or len(retired) < 300:
        raise Problem("交易所上市或退市目录过少")
    return entries + retired


def directory(entries, end, transfers):
    """Select historical lifetimes, never a last-price or current-status screen."""
    records = {}
    for item in entries:
        if item.get("cash") or item["listed"] > end or item.get("exit", "9999") <= "2015-01-05":
            continue
        symbol = item["symbol"]
        if symbol in records or item.get("exit", "9999") <= item["listed"]:
            raise Problem(f"{symbol} 的上市区间不唯一，请核对交易所资料")
        asset = {k: item[k] for k in ("symbol", "kind", "name", "board", "listed")}
        if item.get("exit", "9999") <= end:
            asset["exit"] = item["exit"]
        records[symbol] = asset
    for old, event in transfers.items():
        if event["event"] != "code_change" or not "2015-01-05" <= event["effective_date"] <= end:
            continue
        successor = symbol_of(event["successor"])
        if (
            successor not in records
            or symbol_of(old) in records
            or event["share_conversion_ratio"] != 1
        ):
            raise Problem("换码关系无法唯一还原")
        records[successor]["previous"] = {
            "symbol": symbol_of(old),
            "until": event["effective_date"],
        }
    return sorted(records.values(), key=lambda r: (r["kind"] != "stock", r["symbol"]))


def symbol_of(key):
    if not re.fullmatch(r"\d{6}\.XS(HG|HE)", key):
        raise Problem("证券市场标识不支持")
    return key[:7] + ("SH" if key.endswith("XSHG") else "SZ")


def key_of(symbol):
    return symbol[:7] + ("XSHG" if symbol.endswith(".SH") else "XSHE")


def download(folder: Path, progress, prior=None):
    """Range requests bound memory and support retries without combining different vintages."""
    month = today().replace(day=1)
    with httpx.Client(
        trust_env=False, follow_redirects=False, timeout=httpx.Timeout(55, connect=8)
    ) as client:
        for _ in range(3):
            tag = month.strftime("%Y%m")
            url = CDN.format(tag)
            with client.stream("GET", url, headers={"Range": "bytes=0-3"}) as probe:
                if probe.status_code in (403, 404):
                    month = (month - timedelta(days=1)).replace(day=1)
                    continue
                probe.raise_for_status()
                if probe.status_code != 206 or not re.fullmatch(
                    r"bytes 0-3/[1-9]\d{1,10}", probe.headers.get("Content-Range", "")
                ):
                    raise Problem("回测包不支持分段校验")
                total = int(probe.headers["Content-Range"].split("/")[1])
                modified = probe.headers.get("Last-Modified")
                if (
                    not modified
                    or not 400_000_000 <= total <= 2_500_000_000
                    or probe.read()[:3] != b"BZh"
                ):
                    raise Problem("回测包大小或格式异常")
            if prior and prior["edition"] == tag and prior["modified"] == modified:
                return None
            if prior and prior["edition"] > tag:
                raise Problem("远端版本较旧，已保留本地行情")
            sha = hashlib.sha256()
            with (folder / "input.bz2").open("xb") as dest:
                while dest.tell() < total:
                    start = dest.tell()
                    end = min(total, start + 8 * 1024 * 1024) - 1
                    for attempt in range(3):
                        progress("下载月度行情", 3 + int(37 * start / total))
                        try:
                            with client.stream(
                                "GET",
                                url,
                                headers={
                                    "Range": f"bytes={start}-{end}",
                                    "Accept-Encoding": "identity",
                                },
                            ) as r:
                                r.raise_for_status()
                                if (
                                    r.status_code != 206
                                    or r.headers.get("Last-Modified") != modified
                                    or r.headers.get("Content-Range")
                                    != f"bytes {start}-{end}/{total}"
                                ):
                                    raise Problem("下载期间回测包发生变化")
                                block = bytearray()
                                for part in r.iter_bytes(131072):
                                    block.extend(part)
                                    if len(block) > end - start + 1:
                                        raise Problem("数据分段超过预期")
                                if len(block) != end - start + 1:
                                    raise Problem("数据分段不完整")
                            break
                        except httpx.HTTPError:
                            if attempt == 2:
                                raise
                    sha.update(block)
                    dest.write(block)
            return dict(edition=tag, modified=modified, source=url, source_sha256=sha.hexdigest())
    raise Problem("暂时没有可读取的月度回测包")


class _Progress:
    def __init__(self, stream, total, progress):
        self.stream, self.total, self.progress = stream, total, progress

    def read(self, size):
        self.progress("读取日线与权益事件", 40 + int(28 * self.stream.tell() / self.total))
        return self.stream.read(size)


def extract(folder: Path, progress):
    path = folder / "input.bz2"
    pending = set(ACCEPT)
    seen = 0
    with (
        path.open("rb") as raw,
        tarfile.open(
            fileobj=_Progress(raw, path.stat().st_size, progress), mode="r|bz2", bufsize=262144
        ) as source,
    ):
        for member in source:
            seen += member.size
            if seen > 10_000_000_000 or len(source.members) > 100:
                raise Problem("回测包解压超过限制")
            if member.name not in ACCEPT:
                continue
            if (
                member.name not in pending
                or not member.isreg()
                or member.issparse()
                or not 0 < member.size <= ACCEPT[member.name]
            ):
                raise Problem("回测包成员校验失败")
            pending.remove(member.name)
            with source.extractfile(member) as src, (folder / member.name).open("xb") as f:
                while block := src.read(4 * 1024 * 1024):
                    f.write(block)
                if f.tell() != member.size:
                    raise Problem("行情文件截断")
    if pending:
        raise Problem("回测包缺少所需文件")
    return json.loads((folder / "share_transformation.json").read_text(encoding="utf-8"))


def stock_closes(rows, day):
    """Use the official *same-day* close. Next day's reference price can be ex-rights."""
    header = [
        "交易日期",
        "证券代码",
        "证券简称",
        "前收",
        "开盘",
        "最高",
        "最低",
        "今收",
        "涨跌幅（%）",
        "成交量(万股)",
    ]
    if not rows or rows[0][:10] != header:
        raise Problem("深交所股票日行情表头或单位变化")
    prices = {}
    for row in rows[1:]:
        if len(row) < 10 or row[0] != day or not re.fullmatch(r"[0-9]{6}", row[1]):
            raise Problem("深交所股票日行情日期或代码异常")
        code = row[1] + ".SZ"
        if code[0] not in "03" or Decimal(row[9].replace(",", "")) == 0:
            continue
        opened, high, low, close = [Decimal(v.replace(",", "")) for v in row[4:8]]
        if (
            code in prices
            or not (0 < low <= close <= high and low <= opened <= high)
            or close * 100 != int(close * 100)
        ):
            raise Problem("深交所股票日行情重复或价格异常")
        prices[code] = tuple(map(float, (opened, high, low, close)))
    return prices


def closing_prices(step):
    result = {}
    with exchange.client() as session:
        for day in SZ_CLOSE_DATES:
            step()
            rows = exchange.worksheet(
                exchange.read_source(session, exchange.SZSE, close_request(day))
            )
            result[int(day.replace("-", ""))] = stock_closes(rows, day)
    return result


def supplements(step):
    """Check paid subscription rights separately from free distributions and capital conversions."""
    from ..market import REPORT

    result = []
    with exchange.client() as session:
        for name, fields, where in [
            ("RPT_IPO_ALLOTMENT", "ISSUE_PRICE,PLACING_RATIO,FIRST_NOTICE_DATE", ""),
            (
                "RPT_SHAREBONUS_DET",
                "BONUS_IT_RATIO,BONUS_RATIO,IT_RATIO,NOTICE_DATE,PRETAX_BONUS_RMB",
                "",
            ),
        ]:
            total = None
            seen = set()
            for page in range(1, 151):
                step()
                data = json.loads(
                    exchange.read_source(
                        session,
                        REPORT,
                        dict(
                            reportName=name,
                            columns="SECUCODE,EX_DIVIDEND_DATE," + fields,
                            pageSize=500,
                            pageNumber=page,
                            filter="(EX_DIVIDEND_DATE>='2015-01-01')" + where,
                            sortColumns="EX_DIVIDEND_DATE,SECUCODE",
                            sortTypes="1,1",
                        ),
                    )
                )
                block = data.get("result") if data.get("success") else None
                if not block or not block["data"]:
                    raise Problem("未能复核配股和送转资料")
                if total is None:
                    total = block["count"]
                for item in block["data"]:
                    # A date can have two distinct payments (e.g. a special dividend).
                    key = (
                        item["SECUCODE"],
                        item["EX_DIVIDEND_DATE"],
                        item.get("PRETAX_BONUS_RMB"),
                        item.get("BONUS_IT_RATIO"),
                        item.get("NOTICE_DATE"),
                    )
                    if key in seen:
                        raise Problem("送转或配股分页重复")
                    seen.add(key)
                    result.append(item)
                if page == block["pages"]:
                    break
            if total != len(seen) or total != block["count"]:
                raise Problem("配股或送转记录有缺页")
    return result
