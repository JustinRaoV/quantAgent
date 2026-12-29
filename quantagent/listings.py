"""Screen public Shanghai fund names / Shenzhen ETF names. Never reads the ledger."""

import io
import re
import sys
import zipfile
from datetime import datetime
from xml.etree.ElementTree import ParseError
from zoneinfo import ZoneInfo

import httpx
from defusedxml import ElementTree
from defusedxml.common import DefusedXmlException

SH = "https://www.sse.com.cn/js/common/ssesuggestfunddata.js"
SZ = "https://www.szse.cn/api/report/ShowReport?SHOWTYPE=xlsx&CATALOGID=fund_etf&TABKEY=tab1"
TERMS = re.compile(
    r"美国|美元|美债|美金|美短|美长|美政|美利率|海外债|全球债|国际债|中资|treasur|usd", re.I
)


def shanghai(data):
    # Parse the literal records only. Do not execute downloaded scripts.
    text = data.decode("utf-8-sig")
    stamp = re.search(r"staticDate=([0-9: -]+)", text)
    rows = re.findall(r'val:"(\d{6})",val2:"([^"]+)"', text)
    if not stamp or not rows or len(rows) != text.count("_t.push("):
        raise ValueError("沪市目录格式变化，请查交易所原表")
    return stamp[1], rows


def shenzhen(data):
    with zipfile.ZipFile(io.BytesIO(data)) as sheet:
        key = "xl/worksheets/sheet1.xml"
        if sheet.getinfo(key).file_size > 10_000_000:
            raise ValueError("深市目录过大，请查交易所原表")
        stamp = datetime(*sheet.getinfo(key).date_time).isoformat(sep=" ")
        xml = ElementTree.fromstring(sheet.read(key))
    rows = [
        tuple(n.text or "" for n in r.iterfind(".//{*}t"))[:2] for r in xml.iterfind(".//{*}row")
    ]
    if (
        not rows
        or rows[0] != ("证券代码", "证券简称")
        or any(len(r) != 2 or not re.fullmatch(r"\d{6}", r[0]) or not r[1] for r in rows[1:])
    ):
        raise ValueError("深市目录格式变化，请查交易所原表")
    return stamp, rows[1:]


SOURCES = (
    ("上交所基金目录", SH, shanghai, "SH"),
    ("深交所 ETF 表", SZ, shenzhen, "SZ"),
)
SAMPLES = {"511010", "513100", "512890", "518880"}


def report(*, transport=None):
    """Screen the complete public tables, never a personal selection or position."""
    markets = []
    with httpx.Client(
        transport=transport,
        trust_env=False,
        timeout=httpx.Timeout(12, connect=5),
        follow_redirects=False,
    ) as client:
        for name, url, parse, suffix in SOURCES:
            market = {"name": name, "url": url}
            try:
                with client.stream("GET", url) as res:
                    res.raise_for_status()
                    data = bytearray()
                    for chunk in res.iter_bytes(chunk_size=65536):
                        data.extend(chunk)
                        if len(data) > 8_000_000:
                            raise ValueError("目录过大")
                stamp, rows = parse(bytes(data))
                if (
                    len(rows) < 500
                    or len({r[0] for r in rows}) != len(rows)
                    or any(len(label) > 120 for _, label in rows)
                ):
                    raise ValueError("目录条数或格式异常")
                market.update(
                    stamp=stamp,
                    count=len(rows),
                    etf_count=sum("ETF" in n.upper() for _, n in rows),
                    samples=[code + "." + suffix for code, _ in rows if code in SAMPLES],
                    hits=[
                        {"code": code + "." + suffix, "label": label}
                        for code, label in rows
                        if TERMS.search(label)
                    ],
                )
            except (
                httpx.HTTPError,
                ValueError,
                OverflowError,
                KeyError,
                OSError,
                RuntimeError,
                zipfile.BadZipFile,
                ParseError,
                DefusedXmlException,
            ):
                market["error"] = (
                    "公开目录无法下载或校验。请查交易所原表，不能据此判断是否有相符产品。"
                )
            markets.append(market)
    return {
        "checked": datetime.now(ZoneInfo("Asia/Shanghai")).isoformat(timespec="seconds"),
        "markets": markets,
    }


def main():
    results = report()
    print("核查时间", results["checked"])
    for market in results["markets"]:
        print(market["name"], market["url"])
        if market.get("error"):
            print(market["error"])
            continue
        print(market["stamp"], market["count"], "条记录，简称含 ETF", market["etf_count"])
        for hit in market["hits"]:
            print(hit["code"], hit["label"])
        if market["samples"]:
            print("另核对到样本", " ".join(market["samples"]))
    print("以上为简称筛选。请核对基金合同、上市状态、指数与交易资格，零匹配不等于没有此产品。")
    return int(any("error" in m for m in results["markets"]))


if __name__ == "__main__":
    sys.exit(main())
