"""Read-only public report feeds. Never take an appointment or a period as a release date."""

from __future__ import annotations

import json
import re
import time
from datetime import date

from .. import exchange
from ..db import Problem
from ..market import REPORT

CORE = "SECUCODE,REPORT_DATE,NOTICE_DATE,UPDATE_DATE,CURRENCY,ORG_TYPE,"
TABLES = {
    "calendar": (
        "RPT_PUBLIC_BS_APPOIN",
        "SECUCODE,REPORT_DATE,ACTUAL_PUBLISH_DATE,INFO_CODE",
    ),
    "income": (
        "RPT_F10_FINANCE_GINCOME",
        CORE + "TOTAL_OPERATE_INCOME,OPERATE_INCOME,OPERATE_COST,NETPROFIT,PARENT_NETPROFIT,"
        "DEDUCT_PARENT_NETPROFIT,OPERATE_PROFIT,BASIC_EPS,SALE_EXPENSE,MANAGE_EXPENSE,"
        "FINANCE_EXPENSE,RESEARCH_EXPENSE,TOTAL_PROFIT",
    ),
    "balance": (
        "RPT_F10_FINANCE_GBALANCE",
        CORE + "TOTAL_PARENT_EQUITY,TOTAL_EQUITY,TOTAL_LIABILITIES,TOTAL_ASSETS,INVENTORY,"
        "TOTAL_CURRENT_ASSETS,TOTAL_CURRENT_LIAB,MONETARYFUNDS,SHARE_CAPITAL,ACCOUNTS_RECE",
    ),
    "cash": (
        "RPT_F10_FINANCE_GCASHFLOW",
        CORE + "NETCASH_OPERATE,SALES_SERVICES,CONSTRUCT_LONG_ASSET",
    ),
    "summary": (
        "RPT_LICO_FN_CPD",
        "SECUCODE,REPORTDATE,NOTICE_DATE,UPDATE_DATE,BASIC_EPS,BPS,MGJYXJJE,"
        "WEIGHTAVG_ROE,TOTAL_OPERATE_INCOME,PARENT_NETPROFIT,XSMLL",
    ),
    "shares": (
        "RPT_F10_EH_EQUITY",
        "SECUCODE,END_DATE,NOTICE_DATE,TOTAL_SHARES,LISTING_DATE,INFO_CODE,CHANGE_REASON",
    ),
    "financial_balance": (
        "RPT_DMSK_FN_BALANCE",
        "SECUCODE,REPORT_DATE,NOTICE_DATE,TOTAL_ASSETS,TOTAL_LIABILITIES",
    ),
    "financial_cash": (
        "RPT_DMSK_FN_CASHFLOW",
        "SECUCODE,REPORT_DATE,NOTICE_DATE,NETCASH_OPERATE",
    ),
}
CODE = re.compile(r"(?:6[08]\d{4}\.SH|(?:00|30)\d{4}\.SZ)")
SECURITIES = '(SECURITY_TYPE_CODE in ("058001001","058001008"))'


def date_key(day):
    """Reject placeholders and impossible dates, keep the local calendar date."""
    if isinstance(day, str) and len(day) >= 10:
        try:
            return int(date.fromisoformat(day[:10]).strftime("%Y%m%d"))
        except ValueError:
            pass
    return 0


def rows(session, table, period, step, *, sector=()):
    source, fields = TABLES[table]
    shares = table == "shares"
    column = "REPORTDATE" if table == "summary" else "REPORT_DATE"
    if shares:
        start, end = map(date.fromisoformat, period)
        where = f"(END_DATE>='{start}')(END_DATE<='{end}')"
    else:
        period = date.fromisoformat(period).isoformat()
        where = f"({column}='{period}')"
    condition = where + SECURITIES
    if sector:
        if len(sector) > 150 or not all(CODE.fullmatch(k) for k in sector):
            raise Problem("报表行业范围异常")
        condition += "(SECURITY_CODE in (" + ",".join(f'"{k[:6]}"' for k in sorted(sector)) + "))"
    expected = None
    seen = 0
    for page in range(1, 111):
        step()
        time.sleep(0.13)
        body = exchange.read_source(
            session,
            REPORT,
            {
                "reportName": source,
                "columns": fields,
                "filter": condition,
                "sortColumns": "END_DATE,SECUCODE,NOTICE_DATE" if shares else "SECUCODE",
                "sortTypes": "1,1,1" if shares else "1",
                "pageSize": 500,
                "pageNumber": page,
            },
        )
        reply = json.loads(body)
        block = reply.get("result")
        # Valid public query with no filings yet. The loader independently rejects
        # empty mature periods, including incomplete older-year rechecks.
        if page == 1 and reply.get("code") == 9201 and reply.get("success") is False and not block:
            return
        if not reply.get("success") or not block or not block.get("data"):
            raise Problem(f"{source} 未返回完整数据")
        if expected is None:
            expected = block["count"]
        if expected != block["count"] or not 0 < expected <= 55000:
            raise Problem(f"{source} 分页期间记录数发生变化")
        for item in block["data"]:
            seen += 1
            if not CODE.fullmatch(item.get("SECUCODE") or ""):
                continue
            if shares:
                if not start.isoformat() <= item["END_DATE"][:10] <= end.isoformat():
                    raise Problem("股本变更超出请求区间")
            elif item[column][:10] != period:
                raise Problem("财报与报告期不匹配")
            if not all(k in item for k in fields.split(",")):
                raise Problem(f"{source} 财报字段发生变化")
            yield item
        if page == block["pages"]:
            if seen != expected:
                raise Problem(f"{source} 明细数量与声明不一致")
            return
    raise Problem("财报数据超过分页上限")
