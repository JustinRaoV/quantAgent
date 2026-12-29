from datetime import timedelta

import httpx
import pytest

from quantagent.analytics import portfolio
from quantagent.db import today
from quantagent.ledger import add_entry
from quantagent.market import PublicData, Unavailable, persist, supports
from quantagent.research import document_facts, overlap, prices
from quantagent.types import Entry

STOCK = {"symbol": "600519.SH", "category": "stock", "name": "A"}
ETF = {"symbol": "510300.SH", "category": "etf", "name": "ETF", "currency": "CNY"}
FUND = {"symbol": "110022.OF", "category": "fund", "name": "B"}


def client(data):
    def send(request):
        assert request.method == "GET"
        assert request.url.scheme == "https"
        assert "authorization" not in request.headers
        if isinstance(data, str):
            return httpx.Response(200, text=data)
        return httpx.Response(200, json=data)

    return PublicData(httpx.MockTransport(send))


def test_quote_validation_and_idempotency(c):
    future = (today() + timedelta(days=1)).isoformat()
    payload = {
        "data": {
            "sh510300": {
                "day": [
                    ["2025-01-01", "4", "4", "4.1", "3.8"],
                    ["2025-01-02", "4", "4.1", "4.2", "3.9"],
                    [future, 0, 5, 5, 5],
                ]
            }
        }
    }
    market = client(payload)
    quotes = market.fetch("quotes", ETF)
    assert len(quotes) == 2
    assert persist(c, "quotes", quotes) == 2
    assert persist(c, "quotes", quotes) == 0
    assert "2.50%" in prices(c, [ETF])[0]["text"]
    payload["data"]["sh510300"]["day"][0][2] = "0"
    with pytest.raises(Unavailable):
        market.fetch("quotes", ETF)


def test_fund_unit_not_accumulated_or_money_market():
    payload = {
        "Data": {
            "FundType": "001",
            "SYType": None,
            "LSJZList": [{"FSRQ": "2025-01-02", "DWJZ": "1.0031", "LJJZ": "2.3341"}],
        }
    }
    assert client(payload).fetch("quotes", FUND)[0]["price"] == "1.0031"
    payload["Data"]["SYType"] = "每万份收益"
    with pytest.raises(Unavailable, match="每万份"):
        client(payload).fetch("quotes", FUND)
    assert not supports(FUND, "financials")
    assert supports(ETF, "announcements") and not supports(FUND, "announcements")


def test_exchange_rates():
    xml = '<root><Cube time="2025-01-01"><Cube currency="CNY" rate="7.7"/><Cube currency="USD" rate="1.1"/></Cube></root>'
    records = client(xml).fetch("fx", currencies=["EUR", "USD", "CNY"])
    assert [r["price"] for r in records] == ["7.70000000", "7.00000000"]


def test_financials_exclude_future_and_wrong_symbol():
    row = {
        "SECUCODE": "600519.SH",
        "NOTICE_DATE": "2025-04-01",
        "REPORTDATE": "2024-12-31",
        "PARENT_NETPROFIT": 100,
        "SECURITY_NAME_ABBR": "测试",
    }
    payload = {"result": {"data": [row, row | {"NOTICE_DATE": "2200-10-10"}]}}
    reports = client(payload).fetch("financials", STOCK)
    assert len(reports) == 1 and reports[0]["day"] == "2025-04-01"
    row["SECUCODE"] = "000001.SZ"
    with pytest.raises(Unavailable):
        client(payload).fetch("financials", STOCK)


def test_emoji_path_and_unsupported_sources_rejected():
    with pytest.raises(Unavailable):
        client({})._get("http://127.0.0.1")
    for symbol in ["../", "https://example.org", "XX.?", "LOCAL001", "FX.CNY", "/../"]:
        with pytest.raises(Unavailable):
            client({}).fetch("quotes", STOCK | {"symbol": symbol})
    with pytest.raises(Unavailable):
        client("not json").fetch("quotes", STOCK)


def test_dated_fund_overlap(c):
    from quantagent.ledger import instrument
    from quantagent.types import Instrument

    instrument(c, Instrument(**FUND))
    for a, price in [(ETF, 4), (FUND, 1)]:
        code = a["symbol"][:6]
        html = f"""<div class="boxitem"><h4><a href='http://fund.eastmoney.com/{code}.html'>A</a>
            <font>2025-09-30</font></h4><table><thead><tr><th>股票名称</th>
            <th>股票代码</th><th>占净值比例</th></tr></thead>
            <tbody><tr><td>测试公司</td><td>600519</td><td>5.5%</td></tr></tbody></table></div>"""
        holdings = client(html).fetch("holdings", a)
        assert persist(c, "holdings", holdings) == 1
        assert persist(c, "holdings", holdings) == 0
        assert document_facts(c, "holdings", [a])[0]["day"] == "2025-09-30"
        add_entry(
            c,
            Entry(
                account=1,
                kind="open",
                symbol=a["symbol"],
                quantity=100,
                price=price,
                day=today(),
                ref=code,
            ),
        )
    facts = overlap(c, [ETF, FUND], portfolio(c))
    assert len(facts) == 3
    assert "5.50%" in facts[0]["text"] and "2025-09-30" in facts[0]["text"]


def test_fund_search_is_local_rejects_scripts_and_never_substitutes_treasuries():
    data = """var r = [
        ["159999","AA","纳指ETF测试","指数型"],
        ["000001","CC","纳指ETF联接","指数型"],
        ["510000","BB","国债ETF测试","指数型"],
        ["510001","DD","红利低波ETF测试","指数型"],
        ["510002","EF","沪深ETF联接","指数型"]];"""
    provider = client(data)
    assert [r["symbol"] for r in provider.fund_search("纳斯达克")["items"]] == ["159999.SZ"]
    assert not provider.fund_search("美债")["items"]
    assert provider.fund_search("红利低波")["items"][0]["symbol"] == "510001.SH"
    assert provider.fund_search("159999")["items"][0]["name"] == "纳指ETF测试"
    with pytest.raises(Unavailable):
        client("var r = [];alert('no');").fund_search("纳斯达克")
    with pytest.raises(Unavailable):
        client("var r = [];").fund_search("纳斯达克")
