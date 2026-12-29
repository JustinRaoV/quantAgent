"""Point-in-time universe from the three exchanges. No use of the account ledger."""

from __future__ import annotations

import io
import json
import re
import time
import zipfile
from datetime import date
from decimal import Decimal as D
from functools import lru_cache
from urllib.parse import urlencode, urlsplit

import httpx
from defusedxml import ElementTree

from . import __version__
from .db import Problem, today
from .market import REPORT, Unavailable

SSE = "https://query.sse.com.cn/commonQuery.do"
SSE_FUNDS = "https://query.sse.com.cn/commonSoaQuery.do"
SZSE = "https://www.szse.cn/api/report/ShowReport"
BSE = "https://www.bse.cn/nqxxController/nqxxCnzq.do"
SOURCES = {
    "沪市 ETF": "https://www.sse.com.cn/assortment/fund/etf/list/",
    "深市 ETF": SZSE + "?SHOWTYPE=xlsx&CATALOGID=fund_etf&TABKEY=tab1",
    "深市基金历史行情": "https://www.szse.cn/market/trend/archive/index.html",
    "深市基金上市日": SZSE + "?SHOWTYPE=xlsx&CATALOGID=1105&TABKEY=tab1",
    "沪市股票": "https://www.sse.com.cn/assortment/stock/list/share/",
    "深市 A 股": SZSE + "?SHOWTYPE=xlsx&CATALOGID=1110&TABKEY=tab1",
    "深市 B 股": SZSE + "?SHOWTYPE=xlsx&CATALOGID=1110&TABKEY=tab2",
    "北交所": "https://www.bse.cn/nq/listedcompany.html",
    "股票财务与行业": "https://data.eastmoney.com/bbsj/yjbb.html",
    "股票大宗交易": "https://data.eastmoney.com/dzjy/",
    "行情快照": "https://gu.qq.com/",
    "日线与股票复权": "https://money.finance.sina.com.cn/",
    "基金资料与权益": "https://fundf10.eastmoney.com/",
    "单位净值": "https://fund.eastmoney.com/",
}
REFERERS = {
    "https://fund.eastmoney.com/ETFN_jzzzl.html": SOURCES["单位净值"],
    SSE: SOURCES["沪市股票"],
    SSE_FUNDS: SOURCES["沪市 ETF"],
    SZSE: "https://www.szse.cn/",
    BSE: SOURCES["北交所"],
    REPORT: SOURCES["股票财务与行业"],
}
# Conservative floors guard against initial downloads of only page one.
MINIMUM = {
    "沪市 ETF": 700,
    "深市 ETF": 500,
    "沪市主板": 1400,
    "科创板": 450,
    "沪市 B 股": 20,
    "深市主板": 1150,
    "创业板": 1100,
    "深市 B 股": 15,
    "北交所": 200,
}


def read_source(client, url, params):
    if url not in REFERERS or urlsplit(url).scheme != "https":
        raise Unavailable("未知的目录来源")
    # Retry just the failed public page, not a whole monthly import. Never retry a
    # rejected request or a failed schema/size check.
    for retry in range(3):
        try:
            with client.stream(
                "GET", url, params=params, headers={"Referer": REFERERS[url]}
            ) as response:
                response.raise_for_status()
                data = bytearray()
                for chunk in response.iter_bytes(chunk_size=65536):
                    data.extend(chunk)
                    if len(data) > 8_000_000:
                        raise Unavailable("目录超过读取上限")
                return bytes(data)
        except httpx.HTTPStatusError as exc:
            if retry == 2 or exc.response.status_code not in (502, 503, 504):
                raise
        except (httpx.TimeoutException, httpx.ReadError, httpx.RemoteProtocolError):
            if retry == 2:
                raise
        time.sleep((0.4, 1.5)[retry])


def client(transport=None):
    return httpx.Client(
        transport=transport,
        trust_env=False,
        follow_redirects=False,
        headers={
            "User-Agent": f"Mozilla/5.0 (compatible; QuantAgent/{__version__}; personal research)"
        },
        timeout=httpx.Timeout(18, connect=5),
    )


def label(raw, required=True, limit=120):
    if not isinstance(raw, str):
        raise Unavailable("名称字段缺失")
    value = re.sub(r"\s+", " ", raw.strip())
    if (
        (required and value in ("", "-"))
        or len(value) > limit
        or re.search(r"[\x00-\x1f<>]", value)
    ):
        raise Unavailable("名称字段异常")
    return value if value != "-" else ""


def listed(raw):
    day = date.fromisoformat(raw)
    if not date(1980, 1, 1) <= day <= today():
        raise Unavailable("上市日异常")
    return day.isoformat()


def instrument(code, name, day, board, prefix, exchange, **attrs):
    if not re.fullmatch(prefix, code, re.ASCII):
        raise Unavailable("交易所与代码范围不符")
    kind = "etf" if board.endswith("ETF") else "stock"
    currency = {"沪市 B 股": "USD", "深市 B 股": "HKD"}.get(board, "CNY")
    return dict(
        symbol=f"{code}.{exchange}",
        name=label(name),
        kind=kind,
        board=board,
        currency=currency,
        listed=listed(day),
        **attrs,
    )


def paged_sse(client, url, params, step):
    page = 1
    result = []
    total = None
    while True:
        step()
        data = json.loads(
            read_source(
                client,
                url,
                {
                    **params,
                    "isPagination": "true",
                    "pageHelp.pageSize": 2000,
                    "pageHelp.pageNo": page,
                    "pageHelp.beginPage": page,
                    "pageHelp.cacheSize": 1,
                    "pageHelp.endPage": page,
                },
            )
        )
        rows = data["result"]
        meta = data["pageHelp"]
        if total is None:
            total = int(meta["total"])
        if (
            data.get("actionErrors")
            or data.get("sqlId") != params["sqlId"]
            or not rows
            or int(meta["pageNo"]) != page
            or total != int(meta["total"])
            or not 1 <= total <= 12000
            or page > 60
        ):
            raise Unavailable("沪市分页不完整")
        result.extend(rows)
        if len(result) == total:
            return result
        if len(result) > total or page >= int(meta["pageCount"]):
            raise Unavailable("沪市目录总数不匹配")
        page += 1


def sh_funds(rows):
    out = []
    for r in rows:
        if r["fundType"] != "00" or r["etfApType"] not in ("0", "1"):
            raise Unavailable("沪市 ETF 分类发生变化")
        code = label(r["INDEX_CODE"], False)
        out.append(
            instrument(
                r["fundCode"],
                r["secNameFull"],
                r["listingDate"],
                "沪市 ETF",
                r"5\d{5}",
                "SH",
                manager=label(r["companyName"]),
                category=label(r["subClass"]),
                rawIndex=code,
                rawTracker=label(r["INDEX_NAME"], False),
                active=r["etfApType"] == "1",
                cash=r["subClass"] == "05",
            )
        )
    return out


def sh_stocks(rows, kind):
    board, prefix = {
        "1": ("沪市主板", r"60\d{4}"),
        "2": ("沪市 B 股", r"900\d{3}"),
        "8": ("科创板", r"68\d{4}"),
    }[kind]
    out = []
    for row in rows:
        if row["STOCK_TYPE"] != kind or row["DELIST_DATE"] not in ("", "-", None):
            raise Unavailable("沪市上市状态不符")
        code = row["B_STOCK_CODE" if kind == "2" else "A_STOCK_CODE"]
        out.append(
            instrument(
                code,
                row["SEC_NAME_CN"],
                row["LIST_DATE"],
                board,
                prefix,
                "SH",
                company=label(row["FULL_NAME"]),
                area=label(row["AREA_NAME_DESC"], False),
                sector=label(row["CSRC_CODE_DESC"], False),
            )
        )
    return out


def worksheet(data):
    """Read the inline cells used by SZSE. Do not shift cells around blank columns."""
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        key = "xl/worksheets/sheet1.xml"
        if source.getinfo(key).file_size > 20_000_000:
            raise Unavailable("深市目录过大")
        root = ElementTree.fromstring(source.read(key))
    rows = []
    for row in root.iterfind(".//{*}row"):
        cells = {}
        for cell in row.iterfind("{*}c"):
            pos = cell.get("r", "")[:1]
            if not "A" <= pos <= "Z" or pos in cells or cell.get("t") == "s":
                raise Unavailable("深市表格单元格位置异常")
            cells[pos] = "".join(cell.itertext()).strip()
        rows.append([cells.get(chr(65 + i), "") for i in range(26)])
    if len(rows) < 2:
        raise Unavailable("深市目录为空")
    return rows


def sz_volume_request(day):
    catalog = "1815_stock" if (today() - day).days > 366 else "1815_stock_snapshot"
    return dict(
        SHOWTYPE="xlsx",
        CATALOGID=catalog,
        TABKEY="tab2",
        txtBeginDate=day.isoformat(),
        txtEndDate=day.isoformat(),
    )


def sz_volume_url(day):
    return SZSE + "?" + urlencode(sz_volume_request(day))


@lru_cache(maxsize=12)
def sz_fund_tape(day, transport=None):
    """One public sheet covers all funds for the date. The volume column is in 10,000 units."""
    with client(transport) as c:
        rows = worksheet(read_source(c, SZSE, sz_volume_request(day)))
    if rows[0][:10] != [
        "交易日期",
        "证券代码",
        "证券简称",
        "前收",
        "开盘",
        "最高",
        "最低",
        "今收",
        "涨跌幅（%）",
        "成交量（万份）",
    ]:
        raise Unavailable("深交所历史行情表头或单位变化")
    result = {}
    for r in rows[1:]:
        if r[0] != day.isoformat() or not re.fullmatch(r"[0-9]{6}", r[1]) or r[1] in result:
            raise Unavailable("深交所历史行情表日期或代码异常")
        result[r[1]] = r
    return result


def sz_volume(provider, symbol, pending):
    if len(pending) > 16:
        raise Unavailable("历史零量记录过多，无法核对")
    out = {}
    for day, prices in sorted(pending.items()):
        row = sz_fund_tape(day, getattr(provider, "transport", None)).get(symbol[:6])
        if not row:
            raise Unavailable(f"{symbol} 在 {day} 的深交所行情缺失")
        raw = row[9].replace(",", "")
        if not re.fullmatch(r"[0-9]{1,10}(?:\.[0-9]{1,4})?", raw):
            raise Unavailable("深市历史成交量字段异常")
        lots = D(raw) * 100
        if not lots and len(set(prices)) == 1:
            continue
        if not lots or tuple(D(row[k].replace(",", "")) for k in (4, 7, 5, 6)) != prices:
            raise Unavailable(f"{symbol} 在 {day} 的两处日线不一致或量额无法核实")
        out[day] = lots
    return out


def sz_funds(etf_rows, all_rows):
    if etf_rows[0][:5] != [
        "证券代码",
        "证券简称",
        "拟合指数",
        "当前规模(份)",
        "基金管理人",
    ] or all_rows[0][:5] != ["基金代码", "基金简称", "基金类别", "投资类别", "上市日期"]:
        raise Unavailable("深市基金表结构变化")
    details = [row for row in all_rows[1:] if row[2] == "ETF"]
    by_code = {r[0]: r for r in details}
    if len(by_code) != len(details) or set(by_code) != {r[0] for r in etf_rows[1:]}:
        raise Unavailable("深市 ETF 与上市基金名单不一致，请稍后重试")
    out = []
    for code, name, index, _, manager, *_ in etf_rows[1:]:
        fields = by_code[code]
        if fields[1] != name or fields[6] != manager:
            raise Unavailable("深市两张表的基金简称或管理人不一致")
        key, _, tracker = index.strip().partition(" ")
        out.append(
            instrument(
                code,
                name,
                fields[4],
                "深市 ETF",
                r"15\d{4}",
                "SZ",
                rawIndex=label(key, False),
                rawTracker=label(tracker, False),
                manager=label(manager),
                category=label(fields[3]),
                active="主动ETF" in name.upper(),
                cash="货币" in fields[3],
            )
        )
    return out


def sz_stocks(rows, b_share):
    col = 9 if b_share else 4
    prefix = "B" if b_share else "A"
    if [s.replace(" ", "") for s in rows[0][col : col + 3]] != [
        prefix + "股代码",
        prefix + "股简称",
        prefix + "股上市日期",
    ] or rows[0][17] != "所属行业":
        raise Unavailable("深市股票表结构变化")
    out = []
    for row in rows[1:]:
        board = "深市 B 股" if b_share else {"主板": "深市主板", "创业板": "创业板"}[row[0]]
        pattern = {"深市 B 股": r"20\d{4}", "深市主板": r"00\d{4}", "创业板": r"30\d{4}"}[board]
        out.append(
            instrument(
                *row[col : col + 3],
                board,
                pattern,
                "SZ",
                company=label(row[1]),
                area=label(row[15], False),
                sector=label(row[17], False).split(" ")[-1],
            )
        )
    return out


def beijing(session, step):
    result, total, page = [], None, 0
    while True:
        step()
        raw = read_source(
            session,
            BSE,
            {
                "page": page,
                "typejb": "T",
                "xxzqdm": "",
                "sortfield": "xxzqdm",
                "sorttype": "asc",
                "xxfcbj[]": "2",
                "xxzbqs": "",
                "callback": "callback",
            },
        )
        match = re.fullmatch(rb"\s*callback\((\[.*\])\);?\s*", raw, re.S)
        if not match:
            raise Unavailable("北交所列表格式变化")
        (block,) = json.loads(match[1])
        total = total if total is not None else block["totalElements"]
        if (
            block["number"] != page
            or block["totalElements"] != total
            or not 1 <= total <= 3000
            or not block["content"]
            or len(block["content"]) != block["numberOfElements"]
            or page > 150
        ):
            raise Unavailable("北交所分页发生变化")
        for row in block["content"]:
            if row["xxfcbj"] != "2" or row["xxzqjb"] != "T":
                raise Unavailable("北交所证券状态不符")
            result.append(
                instrument(
                    row["xxzqdm"],
                    row["xxzqjc"],
                    row["fxssrq"],
                    "北交所",
                    r"92\d{4}",
                    "BJ",
                    area=label(row["xxssdq"], False),
                    sector=label(row["xxhyzl"], False),
                )
            )
        page += 1
        if block["lastPage"]:
            if len(result) != total or page != block["totalPages"]:
                raise Unavailable("北交所目录总数不匹配")
            return result


def mainland_listings(session, step=lambda: None, *, b_shares=True, kind=None):
    def sheet(catalog, tab=1):
        step()
        return worksheet(
            read_source(
                session, SZSE, {"SHOWTYPE": "xlsx", "CATALOGID": catalog, "TABKEY": f"tab{tab}"}
            )
        )

    entries = []
    if kind != "stock":
        entries = sh_funds(
            paged_sse(
                session, SSE_FUNDS, dict(sqlId="FUND_LIST", fundType="00", pagecache="false"), step
            )
        )
        entries.extend(sz_funds(sheet("fund_etf"), sheet("1105")))
    if kind == "etf":
        return entries
    for k in "128" if b_shares else "18":
        rows = paged_sse(
            session,
            SSE,
            {
                "STOCK_TYPE": k,
                "REG_PROVINCE": "",
                "CSRC_CODE": "",
                "STOCK_CODE": "",
                "sqlId": "COMMON_SSE_CP_GPJCTPZ_GPLB_GP_L",
                "COMPANY_STATUS": "2,4,5,7,8",
                "type": "inParams",
            },
            step,
        )
        entries.extend(sh_stocks(rows, k))
    entries.extend(sz_stocks(sheet("1110"), False))
    if b_shares:
        entries.extend(sz_stocks(sheet("1110", 2), True))
    return entries


def directory(session, step=lambda: None, *, kind=None):
    entries = mainland_listings(session, step, kind=kind)
    if kind != "etf":
        entries.extend(beijing(session, step))
    return entries


def validate_directory(entries, prior, kind=None):
    from collections import Counter

    boards = {board: "etf" if board.endswith(" ETF") else "stock" for board in MINIMUM}
    expected = {board for board, asset in boards.items() if not kind or kind == asset}
    if not expected or any(boards.get(row["board"]) != row["kind"] for row in entries):
        raise Problem("证券分类与交易所板块不一致")
    counts = Counter(row["board"] for row in entries)
    if len({row["symbol"] for row in entries}) != len(entries) or counts.keys() != expected:
        raise Problem("目录出现重复代码或缺少板块")
    for board in expected:
        minimum = MINIMUM[board]
        if counts[board] < max(minimum, prior.get(board, 0) * 0.9):
            raise Problem(f"{board} 名单异常缩短，已保留原资料")
    return dict(counts)


REPORT_FIELDS = {
    "WEIGHTAVG_ROE": "roe",
    "PARENT_NETPROFIT": "profit",
    "YSTZ": "salesGrowth",
    "SJLTZ": "profitGrowth",
    "BASIC_EPS": "eps",
    "TOTAL_OPERATE_INCOME": "sales",
    "XSMLL": "grossMargin",
    "MGJYXJJE": "cashPerShare",
}
REPORT_COLUMNS = (
    "SECUCODE,SECURITY_TYPE_CODE,SECURITY_NAME_ABBR,ISNEW,PUBLISHNAME,REPORTDATE,NOTICE_DATE,"
    + ",".join(REPORT_FIELDS)
)


def reporting_periods(latest, count=16):
    ends = ("03-31", "06-30", "09-30", "12-31")
    d = date.fromisoformat(latest)
    if d > today() or latest[5:] not in ends:
        raise Unavailable("报告期必须是已结束的自然季度")
    number = d.year * 4 + ends.index(latest[5:])
    return [f"{i // 4}-{ends[i % 4]}" for i in range(number, number - count, -1)]


def statements(session, universe, step=lambda: None, *, quarter=None):
    """Keep only current listed stocks. New issues can have financials before listing."""
    from .market import number

    result, seen, expected = {}, set(), None
    condition = '(ISNEW="1")'
    if quarter is not None:
        condition = "(REPORTDATE='" + reporting_periods(quarter, 1)[0] + "')"
    for page in range(1, 41):
        step()
        reply = json.loads(
            read_source(
                session,
                REPORT,
                {
                    "reportName": "RPT_LICO_FN_CPD",
                    "columns": REPORT_COLUMNS,
                    "filter": condition
                    + '(SECURITY_TYPE_CODE in ("058001001","058001008","058001002"))',
                    "pageSize": 500,
                    "pageNumber": page,
                    "sortColumns": "SECUCODE",
                    "sortTypes": 1,
                },
            ),
            parse_float=D,
        )
        if not reply.get("success"):
            raise Unavailable("财报来源未返回有效结果")
        block = reply["result"]
        count = block["count"]
        if expected is None:
            expected = count
        if count != expected or not block["data"]:
            raise Unavailable("财报分页记录发生变化")
        for r in block["data"]:
            key = r["SECUCODE"]
            if key in seen or (not quarter and r["ISNEW"] != "1"):
                raise Unavailable("财报分页重复或报告标识错误")
            if quarter and r["REPORTDATE"][:10] != quarter:
                raise Unavailable("历史财报与指定报告期不符")
            seen.add(key)
            if key not in universe:
                continue
            period = date.fromisoformat(r["REPORTDATE"][:10])
            publication = date.fromisoformat(r["NOTICE_DATE"][:10])
            if not period <= publication <= today():
                continue
            values = {
                name: float(number(format(r[field], "f") if isinstance(r[field], D) else r[field]))
                for field, name in REPORT_FIELDS.items()
                if r[field] is not None
            }
            if "sales" not in values and "profit" not in values:
                continue
            result[key] = dict(
                period=period.isoformat(),
                published=publication.isoformat(),
                industry=label(r["PUBLISHNAME"] or "", False),
                **values,
            )
        if page == int(block["pages"]):
            if (
                len(seen) != count
                or not result
                or (not quarter and len(result) < 0.9 * len(universe))
            ):
                raise Unavailable("财报覆盖率过低，已保留旧资料")
            return result
    raise Unavailable("财报分页超限")


QUOTE_TYPES = {
    "沪市 ETF": "ETF",
    "深市 ETF": "ETF",
    "沪市主板": "GP-A",
    "深市主板": "GP-A",
    "科创板": "GP-A-KCB",
    "创业板": "GP-A-CYB",
    "北交所": "GP",
    "沪市 B 股": "GP-B",
    "深市 B 股": "GP-B",
}


def snapshot(r, entry, at):
    """Validate quote identity, unit, turnover, reference NAV and price range."""
    from datetime import datetime, timedelta

    from .db import TZ
    from .market import number

    symbol, board = entry["symbol"], entry["board"]
    if (
        len(r) < 83
        or r[2] != symbol[:6]
        or r[61] != QUOTE_TYPES[board]
        or r[82] != entry["currency"]
        or r[0] != {"SH": "1", "SZ": "51", "BJ": "62"}[symbol[-2:]]
    ):
        raise Unavailable("交易所、代码、分类或币种与快照不符")
    stamp = datetime.strptime(r[30], "%Y%m%d%H%M%S").replace(tzinfo=TZ)
    if stamp > at + timedelta(minutes=2) or stamp.date() < date.fromisoformat(entry["listed"]):
        raise Unavailable("行情时间异常")
    price = number(r[3], positive=True)
    previous = number(r[4], positive=True)
    units = number(r[6])
    unit = 1 if board == "科创板" else 100
    volume = unit * units
    px, qty, total = map(number, r[35].split("/"))
    if (
        px != price
        or qty != units
        or units < 0
        or total < 0
        or units != units.to_integral_value()
        or abs((px / previous - 1) * 100 - number(r[32])) > D("0.011")
    ):
        raise Unavailable("价格、涨跌幅或成交量未通过核对")
    traded = total > 0
    out = dict(
        price=float(price),
        previous=float(previous),
        traded=traded,
        amount=float(total),
        at=stamp.isoformat(timespec="seconds"),
        quoteRead=at.isoformat(timespec="seconds"),
    )
    if traded:
        op, hi, lo = (number(r[i], positive=True) for i in (5, 33, 34))
        if not lo <= min(op, price) <= max(op, price) <= hi:
            raise Unavailable("行情高低价不符")
        out.update(
            open=float(op),
            high=float(hi),
            low=float(lo),
            pct=round(float((price / previous - 1) * 100), 4),
        )
        # Some venues can include transactions outside the displayed trading range.
        # Keep the independently consistent price fields. Do not rank by an unverifiable amount.
        if lo * (volume - unit) - 1 <= total <= hi * (volume + unit) + 1 and volume:
            out.update(volume=int(volume), turnover=float(number(r[38])))
        else:
            out.pop("amount")
            out["amountIssue"] = True
        if r[9] and r[19]:
            bid, ask = number(r[9]), number(r[19])
            if 0 < bid < ask:
                out.update(
                    bid=float(bid),
                    ask=float(ask),
                    spread=round(float(20000 * (ask - bid) / (ask + bid)), 4),
                )
    elif volume or price != previous:
        raise Unavailable("零成交记录与价格不符")
    if entry["kind"] == "etf":
        if r[72] and number(r[72]) > 0:
            out["shares"] = int(number(r[72]))
        if traded and not entry["cash"] and r[78] not in ("", "--") and r[77] not in ("", "--"):
            indicative = number(r[78])
            if indicative > 0:
                premium = (px / indicative - 1) * 100
                if abs(premium - number(r[77])) <= D("0.0051"):
                    out.update(iopv=float(indicative), premium=round(float(premium), 5))
    else:
        for i, k in ((39, "pe"), (46, "pb"), (44, "floatCap"), (45, "cap")):
            if r[i] not in ("", "--") and (n := number(r[i])) != 0:
                out[k] = float(n)
    return out


def decode_batch(text, requested, at, *, beijing=None):
    from .funds import feed_code

    keys = {feed_code(s): s for s in requested}
    seen = set()
    out = {}
    for line in text.strip().splitlines():
        if line.strip() in ('v_pv_none_match="1";', ""):
            continue
        match = re.fullmatch(r'v_((?:sh|sz|bj)[0-9]{6})="([^"\r\n]*)";', line.strip())
        if not match or match[1] not in keys or match[1] in seen:
            raise Unavailable("行情批次含未知或重复代码")
        key = match[1]
        seen.add(key)
        symbol = keys[key]
        try:
            fields = match[2].split("~")
            out[symbol] = snapshot(fields, requested[symbol], at)
            if beijing is not None and symbol.endswith(".BJ") and out[symbol]["traded"]:
                beijing[symbol] = fields
        except (ValueError, ArithmeticError):
            continue
    return out


def beijing_blocks(provider, day):
    """Post-close block prints can be outside the displayed auction range."""
    from .market import number

    date.fromisoformat(day)
    params = {
        "reportName": "RPT_DATA_BLOCKTRADE",
        "columns": "SECUCODE,TRADE_DATE,TRADE_MARKET_CODE,DEAL_PRICE,DEAL_VOLUME,DEAL_AMT,CLOSE_PRICE,TRADE_UNIT",
        "filter": f"""(TRADE_DATE='{day}')(TRADE_MARKET_CODE="069001017")""",
        "pageNumber": 1,
        "pageSize": 500,
        "source": "WEB",
        "client": "WEB",
    }
    raw = provider._get(REPORT, params)
    page = raw.get("result")
    if page is None and raw.get("code") == 9201:
        return {}
    if (
        raw.get("success") is not True
        or not page
        or page["pages"] != 1
        or len(page["data"]) != page["count"]
        or page["count"] > 500
    ):
        raise Unavailable("北交所大宗交易明细不完整")
    result = {}
    for row in page["data"]:
        symbol = row["SECUCODE"]
        px, vol, total, close = (
            number(row[k], positive=True)
            for k in ("DEAL_PRICE", "DEAL_VOLUME", "DEAL_AMT", "CLOSE_PRICE")
        )
        if (
            not re.fullmatch(r"\d{6}\.BJ", symbol)
            or row["TRADE_DATE"] != day + " 00:00:00"
            or row["TRADE_MARKET_CODE"] != "069001017"
            or vol != int(vol)
            or abs(px * vol - total) > D(".01")
        ):
            raise Unavailable("大宗交易日期、金额或单位不符")
        n, amount, last = result.get(symbol, (0, D(0), close))
        if close != last:
            raise Unavailable("同日收盘价不一致")
        result[symbol] = int(vol) + n, total + amount, close
    return result


def reconcile_block(quote, fields, block, bar):
    """Only decompose a total independently corroborated by an auction bar and block prints."""
    from .market import number

    n, amount, close = block
    px, lots, gross = map(number, fields[35].split("/"))
    day, op, cl, hi, lo, shares = bar[:6]
    rest = gross - amount
    if (
        fields[30][:8] != day.replace("-", "")
        or quote["at"][:10] != day
        or (op, cl, hi, lo) != tuple(quote[k] for k in ("open", "price", "high", "low"))
        or px != close
        or float(close) != cl
        or abs(lots * 100 - shares - n) >= 100
        or not D(str(lo)) * shares - 1 <= rest <= D(str(hi)) * shares + 1
    ):
        raise Unavailable("大宗交易、日线与快照未能对齐")
    result = quote.copy()
    result.pop("amountIssue", None)
    result.update(
        volume=shares + n,
        amount=float(gross),
        turnover=float(number(fields[38])),
        blockVolume=n,
        blockAmount=float(amount),
        auctionVolume=shares,
        auctionAmount=float(rest),
    )
    return result
