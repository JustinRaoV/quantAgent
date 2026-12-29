"""Reference multiples by exact tracked index. Keep vendors and calculation bases separate."""

from __future__ import annotations

import io
import json
import re
from datetime import datetime
from decimal import Decimal as D
from urllib.parse import urlencode

import httpx
import xlrd

from . import funds
from .db import TZ, now, today
from .exchange import label
from .market import VALUE, Unavailable, number

CNI = "https://www.cnindex.com.cn/index/"
CNI_PAGE = "https://www.cnindex.com.cn/module/index-series.html?act_menu=1&index_type=-1"
CSI = "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/indicator/"
CSI_PAGE = "https://www.csindex.com.cn/#/indices/family/detail?indexCode="
SOURCES = {
    "中证指数指标表": CSI_PAGE + "H30269",
    "国证指数系列": CNI_PAGE,
    "蛋卷基金指数估值": funds.VALUE_PAGE,
}
BASIS = {"csi": "中证 · 总股本", "cni": "国证 · 滚动", "dj": "蛋卷基金"}
# A price and a net total return series of the same index are not interchangeable.
OVERSEAS = {
    "NDX": "NDX",
    "HSTECH": "HKHSTECH",
    "HSI": "HKHSI",
    "HSCEI": "HKHSCEI",
    "SPX": "SP500",
    "DAX": "GDAXI",
    "GDAXI": "GDAXI",
}
PATTERN = r"(?:[0-9]{6}|H[0-9]{5})"
HEADER = [
    "日期Date",
    "指数代码Index Code",
    "指数中文全称Chinese Name(Full)",
    "指数中文简称Index Chinese Name",
    "指数英文全称English Name(Full)",
    "指数英文简称Index English Name",
    "市盈率1（总股本）P/E1",
    "市盈率2（计算用股本）P/E2",
    "股息率1（总股本）D/P1",
    "股息率2（计算用股本）D/P2",
]


def stock_indices(items):
    return {
        r["indexCode"]
        for r in items
        if r.get("indexCode") and r.get("asset") in {"A 股", "跨市场股票", "港股", "海外股票"}
    }


def request(session, url, params=None):
    with session.stream(
        "GET",
        url,
        params=params,
        headers={"Referer": CNI_PAGE if url.startswith(CNI) else "https://www.csindex.com.cn/"},
    ) as r:
        r.raise_for_status()
        data = bytearray()
        for b in r.iter_bytes(32768):
            data.extend(b)
            if len(data) > 500_000:
                raise Unavailable("指数估值文件过大")
        return bytes(data)


def sheet_url(key):
    if not re.fullmatch(PATTERN, key):
        raise Unavailable("指数代码不适用中证指标表")
    return CSI + key + "indicator.xls"


def value(v):
    if v in (None, "", "-", "--"):
        return None
    n = number(v)
    return float(n) if 0 < n < D("100000") else None


def point(code, title, day, vendor, **fields):
    if not code or day > today() or day.weekday() > 4:
        raise Unavailable("指数估值日期或代码不符")
    return dict(
        indexCode=code,
        indexTitle=label(title),
        valueDay=day.isoformat(),
        valueBasis=BASIS[vendor],
        valueRead=now(),
        **{k: v for k, v in fields.items() if v is not None},
    )


def csi_table(content, code):
    if not content.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") or len(content) > 200000:
        raise Unavailable("中证指标表格式不符")
    try:
        book = xlrd.open_workbook(file_contents=content, logfile=io.StringIO(), on_demand=True)
        sheet = book.sheet_by_index(0)
        if sheet.ncols != 10 or not 2 <= sheet.nrows <= 32 or sheet.row_values(0) != HEADER:
            raise Unavailable("中证指标表列名或单位不符")
        rows = [sheet.row_values(i) for i in range(1, sheet.nrows)]
        if any(row[1] != code for row in rows):
            raise Unavailable("中证指标表代码不匹配")
        days = [datetime.strptime(row[0], "%Y%m%d").date() for row in rows]
        if days != sorted(set(days), reverse=True):
            raise Unavailable("中证指标日期重复或未倒序")
        row = rows[0]
        return point(
            code,
            row[2],
            days[0],
            "csi",
            indexPE=value(row[6]),
            indexPE2=value(row[7]),
            indexYield=value(row[8]),
            indexYield2=value(row[9]),
        )
    except Unavailable:
        raise
    except Exception as exc:
        raise Unavailable("无法解析中证指标表") from exc


def csi_record(session, code):
    try:
        return csi_table(request(session, sheet_url(code)), code)
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 404:
            return None
        raise


def cni_records(session, tracked, step=lambda: None):
    def fetch(method, params=None):
        body = json.loads(request(session, CNI + method, params), parse_float=D)
        if body["code"] != 200:
            raise Unavailable("国证指数行情暂不可用")
        return body["data"]

    stamp = fetch("queryDay")
    at = datetime.fromisoformat(stamp)
    if not at.tzinfo:
        raise Unavailable("国证指数日期缺少时区")
    day = at.astimezone(TZ).date()
    seen = set()
    result = {}
    total = None
    for i in range(1, 31):
        step()
        page = fetch("indexList", {"channelCode": "-1", "rows": 200, "pageNum": i})
        if total is None:
            total = page["total"]
        rows = page["rows"]
        if not 1 <= len(rows) <= 200 or page["total"] != total:
            raise Unavailable("国证指数目录不完整")
        for r in rows:
            k = r["indexcode"]
            if not k or k in seen:
                raise Unavailable("国证指数代码重复或缺失")
            seen.add(k)
            if k in tracked:
                result[k] = point(
                    k,
                    r["indexfullcname"] or r["indexname"],
                    day,
                    "cni",
                    indexPE=value(r.get("peDynamic")),
                    indexPB=value(r.get("pb")),
                )
        if len(seen) >= total:
            break
    if len(seen) != total or total < 700 or fetch("queryDay") != stamp:
        raise Unavailable("国证指数目录数量或交易日变化，请重试")
    return result


def overseas(provider, tracked):
    payload = provider._get(VALUE + "/dj")
    out = {}
    for code in sorted(set(OVERSEAS) & tracked):
        key = OVERSEAS[code]
        try:
            ref = funds.index_value(payload, key)
        except Unavailable:
            continue
        out[code] = point(
            code,
            dict(funds.INDICES.values())[key],
            ref.day,
            "dj",
            indexPE=value(ref.pe),
            indexPB=value(ref.pb),
            indexYield=value(ref.dividend),
        )
    if set(OVERSEAS) & tracked and not out:
        raise Unavailable("未找到名称和代码都匹配的境外指数估值")
    return out


def citation(entry):
    key = entry["indexCode"]
    if entry["valueBasis"] == BASIS["csi"]:
        return sheet_url(key)
    if entry["valueBasis"] == BASIS["cni"]:
        return "https://www.cnindex.com.cn/module/index-detail.html?" + urlencode(
            {"act_menu": 1, "indexCode": key}
        )
    return funds.VALUE_PAGE
