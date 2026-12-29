"""Read a specific, checksummed snapshot of the as-announced indicator history.

The inputs below are public financial figures, never executable Python objects. The
calendar and raw (unadjusted) closing capitalisations also let us convert per-share
items at the report's own share count. Never use today's float for old disclosures.
"""

from __future__ import annotations

import json
import os
import re
import time
import zipfile
from urllib.parse import urljoin, urlsplit

import httpx
import numpy as np

from ..db import Problem
from .archive import digest
from .filings import CODE

REPOSITORY = "https://huggingface.co/datasets/joshuaxql/qlib_data"
REVISION = "ee0fa6b2299cb5e927d2df491888c84f6c9c027a"
URL = f"{REPOSITORY}/resolve/{REVISION}/cn_data.zip"
SIZE = 883_089_271
SHA = "50d6fbb35634eb858f0e665e4811cbcbdcaccfba1d1e0084e8b7227deae17757"
LAST_CLOSE = 20260930
SNAPSHOT_DATE = 20261003
# Keep the full common history of both announcement and raw capital records.
# A three-year TTM comparison at the first tradable signal can reach into 2011.
FIRST = 20100331
ENDS = (331, 630, 930, 1231)
# The snapshot uses one observation per field/disclosure, grouped by field id.
ITEM = np.dtype(
    [("field", "<i4"), ("day", "<i4"), ("quarter", "<i4"), ("value", "<f8"), ("prev", "<i8")]
)
PREFIX = re.compile(r"cn_data/financial/([^/]+)/pit\.data")
PIT, PROVIDER, CORRECTION, OBSERVED = 1, 2, 3, 4
CLOSE, NOTICE = 1, 2
# All flow magnitudes are YTD in CNY, ratios labelled % use percentage points.
INPUTS = {
    "parent": "归母净利润",
    "core": "扣非归母净利润",
    "sales": "营业收入",
    "revenue": "营业总收入",
    "gross": "毛利",
    "cash": "经营现金流净额",
    "equity": "普通股净资产",
    "eps": "基本每股收益",
    "roe": "加权平均净资产收益率",
    "gross_margin": "毛利率",
    "net_margin": "销售净利率",
    "op_margin": "营业利润 / 营业总收入",
    "sales_cost": "销售费用率",
    "admin_cost": "管理及研发费用率",
    "finance_cost": "财务费用率",
    "debt": "资产负债率",
    "current": "流动比率",
    "quick": "速动比率",
    "current_assets": "流动资产占比",
    "short_debt": "流动负债占比",
    "collection": "销售收现率",
    "cash_debt": "经营现金流 / 流动负债",
    "cash_margin": "经营现金流 / 营业收入",
    "bps": "每股净资产",
    "ocfps": "每股经营现金流",
    "sps": "每股营业收入",
    "tps": "每股营业总收入",
    "shares": "期末总股本",
    "roa_ytd": "总资产净利率",
    "asset_turn": "总资产周转率",
    "assets": "期末总资产",
    "begin_assets": "年初总资产",
    "net": "合并净利润",
}
MAPPING = {
    "core": "profit_dedt",
    "gross": "gross_margin",
    "eps": "eps",
    "roe": "roe_waa",
    "gross_margin": "grossprofit_margin",
    "net_margin": "netprofit_margin",
    "op_margin": "op_of_gr",
    "sales_cost": "saleexp_to_gr",
    "admin_cost": "adminexp_of_gr",
    "finance_cost": "finaexp_of_gr",
    "debt": "debt_to_assets",
    "current": "current_ratio",
    "quick": "quick_ratio",
    "current_assets": "ca_to_assets",
    "short_debt": "currentdebt_to_debt",
    "collection": "salescash_to_or",
    "cash_debt": "ocf_to_shortdebt",
    "cash_margin": "ocf_to_or",
    "bps": "bps",
    "ocfps": "ocfps",
    "sps": "revenue_ps",
    "tps": "total_revenue_ps",
    "roa_ytd": "npta",
    "asset_turn": "assets_turn",
}
# published is the actual publication (not the scheduled date); known is a
# source-version/observation lower bound. Both must be strictly before the signal.
REPORT = np.dtype(
    [
        ("code", "S9"),
        ("period", "<i4"),
        ("published", "<i4"),
        ("known", "<i4"),
        ("source", "u1"),
        ("document", "S24"),
        ("matched", "u1"),
        ("share_day", "<i4"),
        ("begin_known", "<i4"),
        *((k, "<f8") for k in INPUTS),
    ]
)
CAPITAL = np.dtype(
    [
        ("code", "S9"),
        ("end", "<i4"),
        ("notice", "<i4"),
        ("shares", "<f8"),
        ("source", "u1"),
        ("document", "S24"),
    ]
)


def _part(client, start, end, step):
    url = URL
    for _ in range(5):
        parts = urlsplit(url)
        host = parts.hostname or ""
        if (
            parts.scheme != "https"
            or parts.username
            or parts.password
            or parts.port not in (None, 443)
            or not (
                host == "huggingface.co"
                or host.endswith(".hf.co")
                or host.endswith(".huggingface.co")
            )
        ):
            raise Problem("历史快照返回了未知的下载地址")
        with client.stream(
            "GET", url, headers={"Range": f"bytes={start}-{end - 1}", "Accept-Encoding": "identity"}
        ) as response:
            if response.is_redirect and "location" in response.headers:
                url = urljoin(url, response.headers["location"])
                continue
            response.raise_for_status()
            if (
                response.status_code != 206
                or response.headers.get("Content-Range") != f"bytes {start}-{end - 1}/{SIZE}"
            ):
                raise Problem("历史快照的下载区间与清单不一致")
            body = bytearray()
            for piece in response.iter_bytes(chunk_size=262144):
                step()
                body.extend(piece)
                if len(body) > end - start:
                    raise Problem("财报快照分片长度异常")
            if len(body) != end - start:
                raise Problem("财报快照下载不完整")
            return body
    raise Problem("历史快照的跳转次数异常")


def download(folder, step):
    """Resume interrupted public downloads. Verify the whole file before opening the zip."""
    file = folder / "indicators.part"
    if file.is_symlink() or (file.exists() and (not file.is_file() or file.stat().st_size > SIZE)):
        raise Problem("财报快照暂存路径异常")
    with (
        httpx.Client(timeout=httpx.Timeout(60, connect=10), trust_env=False) as client,
        file.open("ab") as out,
    ):
        file.chmod(0o600)
        while (start := out.tell()) < SIZE:
            step(f"历史公告快照 · {start // 1_000_000} / 883 MB", int(18 * start / SIZE))
            end = min(SIZE, start + 24 * 1024 * 1024)
            for attempt in range(4):
                try:
                    out.write(_part(client, start, end, step))
                    out.flush()
                    break
                except httpx.HTTPError as exc:
                    if attempt == 3 or (
                        isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code < 500
                    ):
                        raise Problem("历史快照下载失败，已保留进度，稍后可重试") from None
                    time.sleep(1 + attempt)
        os.fsync(out.fileno())
    return file


def empty(n):
    a = np.zeros(n, dtype=REPORT)
    for k in INPUTS:
        a[k] = np.nan
    return a


def cap_history(z, code, days):
    def vector(name):
        key = f"cn_data/features/{code}/{name}.day.bin"
        if z.getinfo(key).file_size > (1 + len(days)) * 4:
            raise Problem("历史市值文件长度异常")
        return np.frombuffer(z.read(key), "<f4").astype(float)

    try:
        caps, close = vector("total_mv"), vector("close")
    except KeyError:
        return np.empty(0, dtype=CAPITAL)
    start = int(caps[0])
    if (
        len(close) != len(caps)
        or not 0 <= start <= len(days) - len(caps) + 1
        or close[0] != start
        or caps[0] != start
    ):
        raise Problem("历史股本文件日期轴不一致")
    t = days[start : start + len(caps) - 1]
    valid = np.isfinite(close[1:]) & (close[1:] > 0) & np.isfinite(caps[1:]) & (caps[1:] > 0)
    # total_mv is in ten-thousand CNY. Ignore float32 noise (under 0.5 ppm).
    shares = caps[1:][valid] * 10_000 / close[1:][valid]
    t = t[valid]
    keep = np.flatnonzero(np.abs(np.diff(shares, prepend=0)) > shares * 5e-7)
    a = np.zeros(len(keep), dtype=CAPITAL)
    a["code"], a["end"], a["shares"], a["source"] = code, t[keep], shares[keep], CLOSE
    return a


def snapshot_rows(raw, code, ids, capital):
    if raw[:8] != b"QLPITD2\x00" or len(raw) < 72 or (len(raw) - 72) % (len(ids) * ITEM.itemsize):
        raise Problem("历史财务字段布局异常")
    block = np.frombuffer(raw, dtype=ITEM, offset=72).reshape(len(ids), -1)
    if (
        not np.all(block["field"] == np.arange(1, len(ids) + 1)[:, None])
        or not np.all(block["day"] == block["day"][0])
        or not np.all(block["quarter"] == block["quarter"][0])
    ):
        raise Problem("历史快照混入不同的报告版本")
    quarters = block["quarter"][0]
    if not np.all(np.isin(quarters % 100, (1, 2, 3, 4))):
        raise Problem("报告期无法识别")
    periods = (quarters // 100) * 10000 + np.array(ENDS)[quarters % 100 - 1]
    choose = periods >= FIRST
    values = block["value"][:, choose]
    a = empty(len(values.T))
    a["code"], a["source"], a["period"] = code, PIT, periods[choose]
    a["published"] = a["known"] = block["day"][0, choose]
    if np.any(a["known"] <= a["period"]) or np.any(a["known"] > SNAPSHOT_DATE):
        raise Problem("历史公告日期超出快照可见范围")

    def get(key):
        return values[ids[key]]

    for field, src in MAPPING.items():
        a[field] = get(src)
    for k in ("collection", "cash_margin", "cash_debt"):
        a[k] *= 100
    a["parent"] = get("profit_dedt") + get("extra_item")
    if len(capital) and code != "689009.SH":
        idx = np.searchsorted(capital["end"], a["period"], side="right") - 1
        valid = idx >= 0
        a["shares"][valid] = capital["shares"][idx[valid]]
        a["share_day"][valid] = capital["end"][idx[valid]]
        for k, per in (("sales", "sps"), ("revenue", "tps"), ("cash", "ocfps"), ("equity", "bps")):
            a[k] = a[per] * a["shares"]
    return a


def snapshot(file, step):
    if file.stat().st_size != SIZE or digest(file) != SHA:
        raise Problem("历史快照校验失败，请重新下载")
    reports, capital = [], []
    with zipfile.ZipFile(file) as z:
        if len(z.infolist()) != 71487 or sum(i.file_size for i in z.infolist()) > 5_000_000_000:
            raise Problem("快照清单与预期不符")
        days = np.array(
            [
                int(s.replace("-", ""))
                for s in z.read("cn_data/calendars/day.txt").decode().splitlines()
            ]
        )
        info = json.loads(z.read("cn_data/financial/fields.json"))["fields"]
        ids = {item["name"]: int(i) - 1 for i, item in info.items()}
        if days[-1] != LAST_CLOSE or not np.all(np.diff(days) > 0) or len(ids) != 163:
            raise Problem("财报快照日期或字段数与清单不符")
        for path in z.namelist():
            match = PREFIX.fullmatch(path)
            if not match or not CODE.fullmatch(code := match[1]):
                continue
            if len(reports) % 150 == 0:
                step(f"按公告日解析 · {len(reports):,} 只", 18 + int(4 * len(reports) / 5527))
            caps = cap_history(z, code, days)
            reports.append(snapshot_rows(z.read(path), code, ids, caps))
            capital.append(caps)
    return np.concatenate(reports), np.concatenate(capital)
