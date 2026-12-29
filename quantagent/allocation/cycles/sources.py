"""Public primary data, and named secondary inputs confined to the early stress tests."""

from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from ...db import Problem
from ...platform_io import private_directory
from .annual import URL as ANNUAL_URL
from .annual import extract_annual

SGE = json.loads(Path(__file__).with_name("sge.json").read_bytes())
FRED = {
    "xndx": "NASDAQXNDX",
    "ndxPrice": "NASDAQ100",
    "fx": "DEXCHUS",
    "yield5": "DGS5",
    "yield10": "DGS10",
    "usCPI": "CPIAUCNS",
    "usGDP": "GDPC1",
    "recession": "USREC",
}
CSI = {
    "div": ("H20269", "中证红利低波动全收益指数", "20051230"),
    "broad": ("H00300", "沪深300全收益指数", "20041231"),
    "divWide": ("H00922", "中证红利全收益指数", "20041231"),
    "money": ("H11025", "中证货币基金指数", "20051230"),
    "large": ("H00010", "上证180全收益指数", "20020628"),
    "sse5": ("H00140", "上证5年期国债指数(全价)", "20080102"),
    "sse10": ("H11077", "上证10年期国债指数", "20081231"),
    "sse": ("000001", "上证综合指数", "20000703"),
}
ISSUER = {
    "us1": (
        "239452/ishares-13-year-treasury-bond-etf",
        "SHY",
        "ICE U.S. Treasury 1-3 Year Bond Index",
    ),
    "us5": (
        "239455/ishares-3-7-year-treasury-bond-etf",
        "IEI",
        "ICE US Treasury 3-7 Year Bond Index",
    ),
    "us7": (
        "239456/ishares-7-10-year-treasury-bond-etf",
        "IEF",
        "ICE US Treasury 7-10 Year Bond Index",
    ),
    "us20": (
        "239454/ishares-20-year-treasury-bond-etf",
        "TLT",
        "ICE US Treasury 20+ Year Bond Index",
    ),
    "gold": ("239561/ishares-gold-trust-fund", "IAU", "LBMA Gold Price"),
    "goods": (
        "239757/ishares-sp-gsci-commodityindexed-trust-fund",
        "GSG",
        "S&P GSCI(R) Total Return Index",
    ),
}
EARLY_FUNDS = ("513100", "518880", "511010", "510300")
CGB = "2c9081e50e8767dc010e879acb220021"
BOND = {
    "cgb": (CGB, "00,01,02,03,04,05,06", "CFZS"),
    "duration": (CGB, "02,03,04,05,06", "PJSZFJQ,PJSZFDQSYL"),
    "yieldCN": (CGB, "05", "PJDQSYL"),
    "point5": ("8a8b2ca03a3feea1013a44b98fc533f5", "00", "CFZS"),
    "point10": ("8a8b2ca04b666362014b723482bc4f49", "00", "CFZS"),
}
NBS = {
    "gdpOld": "sj/zxfb/202302/t20230203_1898897.html",
    "gdp16": "sj/zxfb/202302/t20230203_1899403.html",
    "gdp20": "sj/zxfb/202302/t20230203_1900973.html",
    "gdp26": "xxgk/sjfb/zxfb2020/202610/t20261020_1965658.html",
}


@dataclass(frozen=True)
class Source:
    url: str
    post: bool = False
    body: str = ""


def catalogue() -> dict[str, Source]:
    spec = {
        "cpi": Source("https://data.bis.org/static/bulk/WS_LONG_CPI_csv_flat.zip"),
        "sge": Source("https://www.sge.com.cn/graph/Dailyhq", True, "instid=Au99.99"),
        "usStocks": Source(
            "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/F-F_Research_Data_Factors_CSV.zip"
        ),
        "shanghai": Source(
            "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh000001,month,1990-01-01,2026-11-30,600,"
        ),
        "spot": Source("https://www.statmuse.com/money/ask/gold-price-monthly-from-1979-to-2026"),
        "goldEarly": Source("https://www.lazyportfolioetf.com/etf/spdr-gold-trust-gld/"),
    }
    for y in (2005, 2008, 2011):
        spec[f"goldDay{y}"] = Source(
            f"https://www.statmuse.com/money/ask/gold-price-daily-from-{y}-to-{y + 2}"
        )
    for y in range(2006, 2027):
        spec[f"curve{y}"] = Source(
            f"https://yield.chinabond.com.cn/cbweb-pbc-web/pbc/historyQuery?startDate={y}-01-01&endDate={y}-12-31&gjqx=0&qxId=hzsylqx&locale=cn_ZH"
        )
    for code in EARLY_FUNDS:
        for tag, window in (("bars", "2012-01-01,2013-12-31"), ("link", "2014-01-01,2015-12-31")):
            spec[tag + code] = Source(
                f"https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=sh{code},day,{window},600,"
            )
    for code in (*EARLY_FUNDS, "512890", "511260"):
        spec["events" + code] = Source(f"https://fundf10.eastmoney.com/fhsp_{code}.html")
        spec["nav" + code] = Source(f"https://fund.eastmoney.com/pingzhongdata/{code}.js")
    for key, value in FRED.items():
        spec[key] = Source("https://fred.stlouisfed.org/graph/fredgraph.csv?id=" + value)
    for name, (code, _, _) in CSI.items():
        spec[name] = Source(
            "https://www.csindex.com.cn/csindex-home/perf/index-perf?indexCode="
            + code
            + "&startDate=19900101&endDate=20261225"
        )
    for name, (identifier, terms, metric) in BOND.items():
        spec[name] = Source(
            "https://indices.chinabond.com.cn/cbweb-mn/indices/singleIndexQueryResult?"
            f"indexid={identifier}&&qxlxt={terms}&&ltcslx=&&zslxt={metric}&&zslxt1=&&lx=1&&locale=zh_CN",
            True,
        )
    for name, (slug, _, _) in ISSUER.items():
        spec[name] = Source("https://www.ishares.com/us/products/" + slug)
    for name, path in NBS.items():
        spec[name] = Source("https://www.stats.gov.cn/" + path)
    for day, code in SGE.items():
        spec["sge" + day[:7]] = Source(f"https://www.sge.com.cn/sjzx/mrhqsj/{code}")
    spec["annualNYU"] = Source(ANNUAL_URL)
    return spec


def private_write(path: Path, data: bytes) -> None:
    """Publish only a complete file and never overwrite a target through a symlink."""
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        tmp = Path(f.name)
        try:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
            os.replace(tmp, path)
        finally:
            tmp.unlink(missing_ok=True)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def fetch(client, src):
    host = urlsplit(src.url).netloc
    ref = f"https://{host}/"
    if host == "indices.chinabond.com.cn":
        ref += "cbweb-mn/indices/single_index_query?locale=zh_CN"
    headers = {
        "Referer": ref,
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15",
    }
    if src.body:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    result = bytearray()
    with client.stream(
        "POST" if src.post else "GET",
        src.url,
        headers=headers,
        content=src.body.encode() if src.post else None,
    ) as r:
        r.raise_for_status()
        if r.url.scheme != "https":
            raise ValueError("数据源重定向到未加密地址")
        for block in r.iter_bytes():
            if len(block) + len(result) > 20_000_000:
                raise ValueError("响应超过上限")
            result.extend(block)
    if len(result) < 100:
        raise ValueError("响应内容不足")
    return bytes(result)


def validate_payload(key: str, data: bytes):
    """Refuse redirects to help, quota or sign-in pages before sealing."""
    if key in ("usStocks", "cpi"):
        if not data.startswith(b"PK"):
            raise ValueError("数据压缩包")
    elif key in FRED and not data.startswith(("observation_date," + FRED[key]).encode()):
        raise ValueError("FRED 列名")
    elif (
        key in CSI or key in BOND or key in ("sge", "shanghai") or key.startswith(("bars", "link"))
    ):
        if not isinstance(json.loads(data), dict):
            raise ValueError("数据格式")
    elif key.startswith("goldDay") or key == "spot":
        if not all(tag in data for tag in (b"astro-island", b"points", b"close")):
            raise ValueError("金价源未提供完整历史")
    elif key in ISSUER and b"benchmarkData" not in data:
        raise ValueError("未提供基准")
    elif key in NBS or key.startswith(("sge", "curve", "events")):
        if b"<table" not in data.lower():
            raise ValueError("未提供原始表")
    elif key.startswith("nav") and b"Data_netWorthTrend" not in data:
        raise ValueError("净值格式")
    elif key == "goldEarly" and b"const _d = " not in data:
        raise ValueError("未提供历史金价")
    elif key == "annualNYU" and len(data.splitlines()) != 98:
        raise ValueError("年度数据缺失")


def acquire(dest: Path, progress=print):
    """Explicit, resumable network step. A sealed input directory is never refreshed in place."""
    dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    if dest.is_symlink() or os.path.lexists(dest / "sources.json") or not private_directory(dest):
        raise Problem("需要新的私有下载目录，已封存的资料不覆盖")
    items = catalogue()
    with httpx.Client(timeout=55, follow_redirects=True) as client:
        for i, (key, src) in enumerate(items.items(), 1):
            path = dest / key
            if path.is_symlink():
                raise Problem("下载目录包含链接")
            if path.exists():
                if not path.is_file() or path.stat().st_size > 20_000_000:
                    raise Problem("历史研究资料异常 " + key)
                try:
                    validate_payload(key, path.read_bytes())
                except ValueError as err:
                    raise Problem(f"未封存的缓存 {key} 格式异常，请移出该文件后接续") from err
                continue
            progress(f"下载公开资料 {i}/{len(items)} · {urlsplit(src.url).hostname}")
            for attempt in range(3):
                time.sleep(1 if key.startswith("sge") else 0.35)
                try:
                    data = fetch(client, src)
                    if key == "annualNYU":
                        data = extract_annual(data)
                    validate_payload(key, data)
                    break
                except (httpx.HTTPError, ValueError) as err:
                    if (
                        attempt == 2
                        or isinstance(err, httpx.HTTPStatusError)
                        and err.response.status_code in (401, 403, 404, 429)
                    ):
                        if key == "annualNYU":
                            progress("纽约大学年度旁证未取得，跳过该独立附表")
                            data = None
                            break
                        raise Problem(
                            f"公开源 {key} 下载失败，可稍后接续。{type(err).__name__}"
                        ) from err
                    time.sleep(2 ** (attempt + 1))
            if data is not None:
                private_write(path, data)
    seal(dest)


def seal(dest: Path):
    result = {}
    if dest.is_symlink() or os.path.lexists(dest / "sources.json"):
        raise Problem("公开数据源已封存")
    for key, src in catalogue().items():
        path = dest / key
        if key == "annualNYU" and not path.exists() and not path.is_symlink():
            continue
        if not path.is_file() or path.is_symlink() or not 0 < path.stat().st_size <= 20_000_000:
            raise Problem("缺失或异常的公开资料 " + key)
        try:
            validate_payload(key, path.read_bytes())
        except ValueError as err:
            raise Problem("历史数据格式不符 " + key) from err
        result[key] = dict(
            url=src.url,
            method="POST" if src.post else "GET",
            body=src.body,
            sha256=digest(path.read_bytes()),
            at=datetime.fromtimestamp(path.stat().st_mtime, UTC).isoformat(timespec="seconds"),
        )
        if key == "annualNYU":
            result[key]["normalized"] = (
                "Annual table columns 1,2,4,5,8,9,11,12,15 (1-based), 1928–2025, rates in percent, CSV"
            )
    private_write(dest / "sources.json", json.dumps(result, indent=2, sort_keys=True).encode())


class Snapshot:
    def __init__(self, root: Path):
        self.root = root
        path = root / "sources.json"
        if (
            root.is_symlink()
            or path.is_symlink()
            or not path.is_file()
            or path.stat().st_size > 300_000
        ):
            raise Problem("请先下载历史研究数据")
        try:
            self.manifest = json.loads(path.read_bytes())
        except (OSError, ValueError, RecursionError) as err:
            raise Problem("历史研究资料清单损坏") from err
        sources = catalogue()
        if not isinstance(self.manifest, dict) or set(self.manifest) not in (
            set(sources),
            set(sources) - {"annualNYU"},
        ):
            raise Problem("资料清单与当前研究不符")
        for k, s in sources.items():
            if k == "annualNYU" and k not in self.manifest:
                continue
            row = self.manifest[k]
            fields = {"url", "method", "body", "sha256", "at"}
            if k == "annualNYU":
                fields.add("normalized")
            if (
                not isinstance(row, dict)
                or set(row) != fields
                or not all(isinstance(v, str) for v in row.values())
                or not re.fullmatch("[0-9a-f]{64}", row["sha256"])
            ):
                raise Problem("资料清单内容异常 " + k)
            try:
                if datetime.fromisoformat(row["at"]).tzinfo is None:
                    raise ValueError
            except ValueError as err:
                raise Problem("资料清单时间异常 " + k) from err
            if (row["url"], row["method"], row["body"]) != (
                s.url,
                "POST" if s.post else "GET",
                s.body,
            ):
                raise Problem("来源不符 " + k)

    def raw(self, key):
        source = self.manifest[key]
        path = self.root / key
        if path.is_symlink() or not path.is_file() or path.stat().st_size > 20_000_000:
            raise Problem("历史研究来源缺失 " + key)
        data = path.read_bytes()
        if digest(data) != source["sha256"]:
            raise Problem("资料校验不通过 " + key)
        return data

    def text(self, key):
        return self.raw(key).decode("utf-8-sig")

    def json(self, key):
        return json.loads(self.raw(key))
