"""Exchange contracts, point-in-time arithmetic, isolated public storage and strategy integration."""

import threading
from datetime import date, datetime
from decimal import Decimal as D
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from quantagent import exchange, funds, valuation
from quantagent import screen_series as series
from quantagent.api import create_app
from quantagent.db import TZ, Problem
from quantagent.history import Dividend, History, Split
from quantagent.market import Unavailable
from quantagent.screen_sync import NAV_SHEET, Refresh
from quantagent.substitution import Substitution, compare
from quantagent.universe import Universe, enrich_close, group, unpack
from tests.screen_seed import BEIJING, FIXED, FLOORS, SHARE, A, B, C, bar, fund, sample, seed

CLOCK = datetime(2024, 4, 3, 17, tzinfo=TZ)
STAMP = CLOCK.isoformat()
DAY = "2024-04-03"
HOST = "http://127.0.0.1:8765"
TOKEN = "private-screen-test-capability"
AUTH = {"Authorization": "Bearer " + TOKEN}


@pytest.fixture
def store(tmp_path):
    return seed(tmp_path)


def test_offline_audit_counts_coverage_and_detects_wrong_figures(store):
    report = store.verify()
    assert report["etf"]["paired_nav"] == 5
    assert report["stock"]["charts"] == 2 and report["stock"]["reports"] == 6
    with store.db(write=True) as db:
        db.execute("UPDATE security SET stats=json_set(stats,'$.r20',12345) WHERE symbol=?", (A,))
    with pytest.raises(Problem, match="复算"):
        store.verify()


def test_exchange_list_validation_fails_closed_and_reused_codes_drop_old_charts(store, monkeypatch):
    original = store.state()
    monkeypatch.setattr(exchange, "MINIMUM", FLOORS)
    for bad in (sample()[:-1], sample() + [sample()[0]], sample()[1:]):
        with pytest.raises(Problem):
            store.update_directory(bad)
        assert store.state() == original
        assert store.details(A)["chart"]
    rows = sample()
    rows[0]["listed"] = "2024-01-02"
    store.update_directory(rows)
    assert store.details(A)["chart"] is None and "price" not in store.find(A)
    assert store.details(B)["chart"]["symbol"] == B
    assert store.file.stat().st_mode & 0o077 == 0
    assert store.root.stat().st_mode & 0o077 == 0


@pytest.mark.parametrize("kind,other", [("etf", SHARE), ("stock", A)])
def test_scoped_listing_refresh_preserves_unrequested_market(store, monkeypatch, kind, other):
    monkeypatch.setattr(exchange, "MINIMUM", FLOORS)
    before = store.details(other)
    initial = store.state()
    rows = [row for row in sample() if row["kind"] == kind]
    rows[0]["name"] = "新简称"
    store.update_directory(rows, kind)
    assert store.find(rows[0]["symbol"])["name"] == "新简称"
    assert store.details(other) == before
    assert store.state()["directory"] == initial["directory"]
    assert store.state()["counts"] == initial["counts"]
    assert store.board(kind)["meta"]["directoryForKind"]
    for bad in (
        sample(),
        rows[:-1] if kind == "stock" else [r for r in rows if r["symbol"] != C],
        [rows[0] | {"symbol": other}, *rows[1:]],
        [rows[0] | {"kind": "other"}, *rows[1:]],
    ):
        with pytest.raises(Problem):
            store.update_directory(bad, kind)
        assert store.find(rows[0]["symbol"])["name"] == "新简称"
        assert store.details(other) == before
    assert store.verify()["etf"]["charts"] == 5


def test_first_etf_download_never_requests_stock_lists_quotes_or_statements(tmp_path, monkeypatch):
    monkeypatch.setattr(exchange, "MINIMUM", FLOORS)
    rows = [r for r in sample() if r["kind"] == "etf"]

    def sse(_, url, *args):
        assert url == exchange.SSE_FUNDS
        return []

    def request(_, url, params):
        if url == exchange.SZSE:
            assert params["CATALOGID"] in ("fund_etf", "1105")
        else:
            assert url == NAV_SHEET and not params
        return b""

    monkeypatch.setattr(exchange, "paged_sse", sse)
    monkeypatch.setattr(exchange, "read_source", request)
    monkeypatch.setattr(exchange, "worksheet", lambda _: [])
    monkeypatch.setattr(
        exchange, "sh_funds", lambda _: [r for r in rows if r["board"] == "沪市 ETF"]
    )
    monkeypatch.setattr(
        exchange, "sz_funds", lambda *_: [r for r in rows if r["board"] == "深市 ETF"]
    )
    monkeypatch.setattr(exchange, "beijing", lambda *_: pytest.fail("不应请求北交所"))
    monkeypatch.setattr(exchange, "statements", lambda *_: pytest.fail("不应请求财报"))
    monkeypatch.setattr(series, "calendar", lambda *_: [])
    monkeypatch.setattr(series, "recent_units", lambda *_: {})
    cache = Universe(tmp_path)
    task = Refresh(cache, SimpleNamespace())

    def quotes(entries, *, kind):
        assert kind == "etf" and set(entries) == {r["symbol"] for r in rows}
        cache.save_batch("quote", {A: {"at": STAMP, "price": 3.5}}, kind=kind)

    monkeypatch.setattr(task, "_quotes", quotes)
    task.start("listings", "etf", [])
    task.thread.join(2)
    assert task.status()["phase"] == "更新完成"
    assert task.status()["listed"] and task.status()["quoted"]
    assert cache.board("stock")["items"] == []
    assert not cache.board("stock")["meta"]["quoteForKind"]
    assert cache.board("etf")["meta"]["quoteForKind"]
    assert cache.find(A)["price"] == 3.5
    assert "directory" not in cache.state()
    # Adding stocks later does not invalidate the ETF download.
    cache.update_directory([r for r in sample() if r["kind"] == "stock"], "stock")
    assert cache.find(A)["price"] == 3.5 and cache.verify()["stock"]["listed"] == 2


def test_two_shenzhen_lists_must_agree_and_shanghai_cash_is_included():
    etf = [
        ["证券代码", "证券简称", "拟合指数", "当前规模(份)", "基金管理人"],
        ["159941", "纳指ETF", "NDX 纳指100", "1000", "甲"],
    ]
    details = [
        ["基金代码", "基金简称", "基金类别", "投资类别", "上市日期"],
        ["159941", "纳指ETF", "ETF", "股票基金", "2020-02-01", "", "甲"],
    ]
    (row,) = exchange.sz_funds(etf, details)
    assert row["rawIndex"] == "NDX" and row["symbol"] == C
    for i, value in [(6, "乙"), (2, "普通基金"), (1, "更名")]:
        other = details[1].copy()
        other[i] = value
        with pytest.raises(Unavailable):
            exchange.sz_funds(etf, [details[0], other])
    (cash,) = exchange.sh_funds(
        [
            dict(
                fundType="00",
                etfApType="0",
                INDEX_CODE="-",
                INDEX_NAME="-",
                fundCode="511990",
                secNameFull="货币ETF",
                listingDate="2016-01-01",
                companyName="乙",
                subClass="05",
            )
        ]
    )
    assert cash["cash"] and group(cash, {}, {})["style"] == "货币"
    with pytest.raises(Unavailable):
        exchange.instrument("900001", "错配", DAY, "沪市主板", r"60\d{4}", "SH")
    assert (
        exchange.instrument("900001", "乙", DAY, "沪市 B 股", r"900\d{3}", "SH")["currency"]
        == "USD"
    )
    assert (
        exchange.instrument("200001", "丙", DAY, "深市 B 股", r"20\d{4}", "SZ")["currency"] == "HKD"
    )


def test_same_index_does_not_mix_enhanced_active_gold_and_overlapping_themes():
    def peer(row, tracker=""):
        return group(row, {"tracker": tracker}, {})["peer"]

    assert peer(fund(index="399300")) == peer(fund(index="000300"))
    assert peer(fund(index="399905")) == peer(fund(index="000905"))
    assert peer(fund(active=True)) is None
    assert peer(fund(name="指数增强ETF")) != peer(fund())
    assert peer(fund(index="H30269")) != peer(fund(index="930955"))
    gold = fund(index="", category="06")
    assert peer(gold, "上海金") != peer(gold, "黄金9999")
    assert not peer(fund(index=""), "纳斯达克100指数")
    assert not peer(fund(index="000300/399905"))


def quote(**changes):
    parts = [""] * 83
    for k, v in {
        0: 1,
        2: 513100,
        3: 2,
        4: 2,
        5: 2,
        6: 100,
        9: 1.999,
        19: 2.001,
        30: "20240403150101",
        32: 0,
        33: 2,
        34: 2,
        35: "2/100/20000",
        38: 15,
        61: "ETF",
        72: 123,
        77: 0,
        78: 2,
        82: "CNY",
    }.items():
        parts[k] = str(v)
    for k, v in changes.items():
        parts[int(k)] = v
    return parts


def test_quote_units_spread_premium_batch_identity_and_missing_trades():
    raw = 'v_sh513100="' + "~".join(quote()) + '";'
    q = exchange.decode_batch(raw, {A: fund()}, CLOCK)[A]
    assert (q["volume"], q["amount"], q["premium"], q["spread"]) == (10000, 20000, 0, 10)
    assert "premium" not in exchange.snapshot(quote(**{"77": "1"}), fund(), CLOCK)
    bad = exchange.snapshot(quote(**{"35": "2/100/1000000"}), fund(), CLOCK)
    assert bad["amountIssue"] and "amount" not in bad and "volume" not in bad
    empty = exchange.snapshot(quote(**{"35": "2/0/0", "6": "0"}), fund(), CLOCK)
    assert not empty["traded"] and not {"pct", "volume", "open", "iopv"} & empty.keys()
    star = dict(
        symbol="688001.SH", board="科创板", kind="stock", currency="CNY", listed="2020-03-04"
    )
    shares = exchange.snapshot(
        quote(**{"2": "688001", "61": "GP-A-KCB", "35": "2/100/200", "39": "-2", "46": "1.8"}),
        star,
        CLOCK,
    )
    assert (shares["volume"], shares["pe"], shares["pb"]) == (100, -2, 1.8)
    for damage in (raw + "\n" + raw, raw.replace("sh513100", "sh510300"), raw + "evil()"):
        with pytest.raises(Unavailable):
            exchange.decode_batch(damage, {A: fund()}, CLOCK)


@pytest.mark.parametrize(
    "key,value",
    [
        (0, "51"),
        (2, "513300"),
        (30, "20240501150101"),
        (32, "8"),
        (34, "2.5"),
        (35, "2/1/2"),
        (61, "GP-A"),
        (82, "HKD"),
    ],
)
def test_rejects_unexpected_currency_market_prices_and_dates(key, value):
    with pytest.raises(Unavailable):
        exchange.snapshot(quote(**{str(key): value}), fund(), CLOCK)


def test_beijing_post_close_total_requires_independent_block_and_auction_prints():
    fields = quote(**{"0": "62", "2": "920001", "61": "GP", "6": "1100", "35": "2/1100/160000"})
    raw = 'v_bj920001="' + "~".join(fields) + '";'
    captured = {}
    q = exchange.decode_batch(raw, {BEIJING: sample()[-1]}, CLOCK, beijing=captured)[BEIJING]
    assert q["amountIssue"] and "amount" not in q and captured[BEIJING] == fields
    trade = dict(
        SECUCODE=BEIJING,
        TRADE_DATE=DAY + " 00:00:00",
        DEAL_PRICE="1.4",
        DEAL_VOLUME=100000,
        DEAL_AMT=140000,
        CLOSE_PRICE=2,
        TRADE_MARKET_CODE="069001017",
    )
    provider = SimpleNamespace(
        _get=lambda url, params: dict(success=True, result=dict(pages=1, count=1, data=[trade]))
    )
    block = exchange.beijing_blocks(provider, DAY)[BEIJING]
    barrow = [DAY, 2, 2, 2, 2, 10000]
    checked = exchange.reconcile_block(q, fields, block, barrow)
    assert checked["blockAmount"] == 140000 and checked["auctionAmount"] == 20000
    assert (
        checked["volume"] == 110000 and checked["amount"] == 160000 and "amountIssue" not in checked
    )
    assert "大宗交易明细" in series.sources(sample()[-1] | checked)
    old = q | dict(at=DAY + "T15:01:30+08:00")
    merged = enrich_close(old, checked)
    assert (
        merged["at"] == old["at"]
        and merged["blockAt"] == checked["at"]
        and "amountIssue" not in merged
    )
    assert not enrich_close(old | dict(price=2.01), checked)
    assert not enrich_close(old | dict(at=DAY + "T15:02:35+08:00"), checked)
    for candidate in [barrow[:5] + [9900], ["2024-04-02", *barrow[1:]]]:
        with pytest.raises(Unavailable):
            exchange.reconcile_block(q, fields, block, candidate)
    trade["DEAL_PRICE"] = "1.5"
    with pytest.raises(Unavailable):
        exchange.beijing_blocks(provider, DAY)


def test_low_quote_coverage_cannot_overwrite_previous_version(store, monkeypatch):
    old = store.find(A)
    r = Refresh(store, SimpleNamespace(_get=lambda *a, **k: 'v_pv_none_match="1";'))
    monkeypatch.setattr(r, "_check", lambda *args: None)
    with pytest.raises(Unavailable, match="90%"):
        r._quotes(store.symbols())
    assert store.find(A) == old
    assert not store.save_batch("quote", {A: {"at": "2018-05-01", "price": 40}})
    assert store.find(A)["price"] == old["price"]
    with pytest.raises(Unavailable):
        store.save_batch(
            "quote", {A: {"at": "2099-01-01", "price": 99}, "missing": {"at": "2016-01-01"}}
        )
    assert store.find(A) == old


def test_verified_volume_converts_ten_thousand_fund_units_to_lots(monkeypatch):
    day = date(2024, 4, 2)
    row = ["2024-04-02", "159941", "甲", "1", "1.05", "1.1", "1", "1.07", "7", "12,345.67"]
    monkeypatch.setattr(exchange, "sz_fund_tape", lambda *args: {"159941": row})
    prices = tuple(map(D, ("1.05", "1.07", "1.1", "1")))
    result = exchange.sz_volume(None, C, {day: prices})
    assert result == {day: D("1234567")}
    row[5] = "1.09"
    with pytest.raises(Unavailable):
        exchange.sz_volume(None, C, {day: prices})
    bars = [bar("2024-04-01", 1), bar("2024-04-02", 1, 0), bar(DAY, 1)]
    s, x = series.build_chart(
        fund(C), bars, None, STAMP, events=([], []), confirmed={str(day): "1234567"}
    )
    assert x["rows"][1][series.VOLUME] == 123456700
    assert series.to_series(x, fund(C) | s).bars[1].volume_source == "szse"
    s, x = series.build_chart(fund(C), bars, None, STAMP, events=([], []))
    with pytest.raises(Unavailable):
        series.to_series(x, fund(C) | s)


def test_listing_date_incomplete_day_and_source_validation():
    rows = [bar(f"2024-04-0{i}", 2) for i in range(1, 4)]
    saved, _ = series.daily_rows(rows, CLOCK.replace(hour=15), "2024-04-02")
    assert len(saved) == 1 and saved[0][0] == "2024-04-02"
    for broken in (
        rows + rows[-1:],
        list(reversed(rows)),
        [rows[0] | {"volume": "0.1"}],
        [rows[0] | {"high": 1}],
        [bar("2024-03-31", 2)],
    ):
        with pytest.raises(Unavailable):
            series.daily_rows(broken, CLOCK, "2020-01-01")
    with pytest.raises(Unavailable):
        series.build_chart(
            fund(),
            rows,
            {"traded": True, "at": STAMP, "open": 2, "price": 3, "low": 2, "high": 3},
            STAMP,
        )


def test_stock_price_adjustment_uses_last_effective_factor_and_excludes_non_json():
    content = 'var sh600001qfq={"total":2,"data":[{"d":"2024-04-03","f":"1"},{"d":"2024-01-01","f":"2"}]};'
    factors = series.parse_factors(content, SHARE)
    stats, chart = series.build_chart(
        sample()[-2], [bar("2024-04-02", 20), bar(DAY, 10)], None, STAMP, factors=factors
    )
    assert stats["spark"] == [10, 10] and chart["rows"][0][2] == 20
    assert "r5" not in stats and "drawdown" not in stats
    for source in [
        content + "alert(1)",
        content.replace("600001", "600002"),
        content.replace(':"1"', ':"0"'),
        content.replace("2024-01-01", "2024-04-03"),
        content.replace('total":2', 'total":3'),
    ]:
        with pytest.raises(Unavailable):
            series.parse_factors(source, SHARE)
    with pytest.raises(Unavailable):
        series.to_series(chart, sample()[-2] | stats)


def test_empty_star_factors_require_daily_cross_checks_before_publishing_adjustments():
    entry = sample()[-2] | dict(board="科创板", symbol="689009.SH")
    prices = [bar("2024-04-02", 12), bar(DAY, 10)]
    line = ["2024-04-02", "11", "11", "11", "11", "100000"]
    last = [DAY, "10", "10", "10", "10", "100000"]
    empty = 'var sh689009qfq={"total":0,"data":[]}'
    links = []

    def get(url, params=None, *, raw=False):
        if url == series.SINA:
            return prices
        if url == series.TENCENT:
            links.append(params)
            return {"code": 0, "data": {"sh689009": {"qfqday": [line, last]}}}
        assert url == series.factor_url(entry["symbol"]) and raw
        return empty

    provider = SimpleNamespace(_get=get)
    stats, c = series.download_chart(provider, entry, None)
    assert stats["spark"] == [11, 10] and c["rows"][0][2] == 12
    assert stats["adjustSource"] == "腾讯证券" and links[0]["param"].endswith("640,qfq")
    assert "前复权行情 1" in series.sources(entry | stats)
    for index, value in [(0, "2024-04-01"), (5, "1000"), (3, "15")]:
        orig = line[index]
        line[index] = value
        with pytest.raises(Unavailable):
            series.download_chart(provider, entry, None)
        line[index] = orig
    last[1:5] = ["9"] * 4
    with pytest.raises(Unavailable):
        series.download_chart(provider, entry, None)
    with pytest.raises(Unavailable):
        series.download_chart(provider, entry | dict(board="深市主板"), None)
    with pytest.raises(Unavailable):
        series.parse_factors(empty.replace("[]", "{}"), entry["symbol"])


def test_adjusted_return_dividends_nav_alignment_and_partial_history():
    bars = [bar("2024-04-01", 2), bar("2024-04-02", "1.9"), bar(DAY, "0.95")]
    events = (
        [Dividend(ex="2024-04-02", pay=DAY, cash=".10")],
        [Split(day="2024-04-02", ratio="2")],
    )
    nav = funds.NetWorth(
        symbol=A, fetched=STAMP, values=[dict(day=b["day"], value="1.9") for b in bars[:2]]
    )
    s, c = series.build_chart(fund(), bars, None, STAMP, events=events, nav=nav)
    assert s["spark"] == [0.95] * 3
    assert s["pairDay"] == "2024-04-01" and s["pair"] == pytest.approx(100 / 19, abs=1e-6)
    assert s["pairCount"] == 1 and "abs20" not in s and c["rows"][1][7] is None
    with pytest.raises(Unavailable):
        series.build_chart(
            fund(), bars, None, STAMP, events=events, nav=nav.model_copy(update={"symbol": B})
        )
    s, c = series.build_chart(fund(), bars, None, STAMP, events=([], []))
    assert "returnIssue" in s and "spark" not in s
    with pytest.raises(Unavailable):
        series.to_series(c, fund() | s)
    s, c = series.build_chart(fund(cash=True), bars, None, STAMP, events=events, nav=nav)
    assert "spark" not in s and "pair" not in s and "dividends" not in c


def test_same_day_combination_requires_verified_order_of_rights():
    split = Split(day="2024-11-29", ratio="2.5")
    cash = Dividend(ex="2024-12-02", pay="2024-12-03", cash=".1292")
    bars = [bar("2024-11-29", 5), bar("2024-12-02", "1.8708")]
    s, c = series.build_chart(
        fund("159922.SZ"), bars, None, "2024-12-03T17:00:00+08:00", events=([cash], [split])
    )
    assert s["spark"] == [1.8708, 1.8708] and len(s["rightsSources"]) == 1
    tape = series.to_series(c, fund("159922.SZ") | s)
    assert tape.events()[0][cash.ex].cash == D(".1292")
    invalid, _ = series.build_chart(
        fund(), bars, None, "2024-12-03T17:00:00+08:00", events=([cash], [split])
    )
    assert "returnIssue" in invalid


def test_unit_markers_and_reported_returns_catch_misassigned_dividends_and_missing_events():
    values = [
        funds.Observation(day="2024-04-01", value=1),
        funds.Observation(day="2024-04-02", value=".90"),
    ]
    data = [{"unitMoney": ""}, {"unitMoney": "分红", "equityReturn": 0}]
    valid = ([Dividend(ex="2024-04-02", pay=DAY, cash=".10")], [])
    funds.verify_rights(values, data, valid, values[0].day)
    with pytest.raises(Unavailable):
        funds.verify_rights(values, data, ([], []), values[0].day)
    data[1]["unitMoney"] = ""
    funds.verify_rights(values, data, valid, values[0].day)
    assert funds.unpaired_days(values, data) == [values[1].day]
    data[1]["equityReturn"] = -10
    with pytest.raises(Unavailable):
        funds.verify_rights(values, data, valid, values[0].day)
    data[1]["unitMoney"] = "分红"
    with pytest.raises(Unavailable):
        funds.verify_rights(values, data, valid, values[0].day)


def test_risk_returns_and_premium_windows():
    rows = [[str(i), 1, 1, 1, 1, 100, 1, 1] for i in range(251)]
    rows[3][6] = 2
    rows[-1][2] = 1.1
    rows[-1][6] = 1.1
    stats = series.price_stats(rows)
    assert stats["r250"] == 10 and stats["drawdown"] == -50 and stats["volatility"] > 0
    assert stats["avg20"] == 100.5 and stats["med20"] == 100 and len(stats["spark"]) == 21
    assert "volatility" not in series.price_stats(rows[1:])
    p = series.paired_stats(rows)
    assert p["pairCount"] == 250 and p["abs20"] == 0 and p["rank"] == 100 and p["pair"] == 10


def test_daily_append_stops_at_ex_events_and_never_enables_incomplete_tapes():
    prices = [bar("2024-04-01", 2), bar("2024-04-02", 2)]
    s, c = series.build_chart(fund(), prices, None, STAMP, events=([], []))
    q = fund() | s | exchange.snapshot(quote(), fund(), CLOCK)
    days = ("2024-04-02", DAY)
    assert not series.extend(q | dict(previous=1.95), c, days, {}, STAMP)
    assert not series.extend(q, c, ("2024-04-01", DAY), {}, STAMP)
    assert not series.extend(q, c | {"dividends": [{"ex": DAY}]}, days, {}, STAMP)
    changes = series.extend(q, c, days, {}, STAMP)
    assert changes["pendingChecks"] == 1 and changes["end"] == DAY
    with pytest.raises(Unavailable):
        series.to_series(c, q | changes)


def test_recent_nav_header_dates_and_unit_basis_are_checked():
    def tr(*fields, tag="td", key=""):
        return f'<tr id="{key}">' + "".join(f"<{tag}>{s}</{tag}>" for s in fields) + "</tr>"

    table = '<table id="oTable">' + tr(
        "a", "b", "c", "基金代码", "基金简称", DAY, "2024-04-02", tag="th"
    )
    table += tr(*(["单位净值", "累计净值"] * 2), tag="th")
    table += (
        tr("", "", "", "513100", "测试", "1", "2", "0.95", "5", "", "", "", "", key="tr513100")
        + "</table>"
    )
    assert series.recent_units(table) == {"513100": {DAY: 1, "2024-04-02": 0.95}}
    for broken in [
        table.replace("单位净值", "累计净值"),
        table.replace("tr513100", "tr513101"),
        table.replace(DAY, "2024-04-01"),
    ]:
        with pytest.raises(Unavailable):
            series.recent_units(broken)


def test_financial_reports_current_pages_publish_date_and_missing_values():
    record = dict(
        SECUCODE=SHARE, ISNEW="1", REPORTDATE="2024-03-31", NOTICE_DATE=DAY, PUBLISHNAME="制造"
    )
    record.update(dict.fromkeys(exchange.REPORT_FIELDS))
    record.update(TOTAL_OPERATE_INCOME=130, WEIGHTAVG_ROE=2.3, YSTZ=-5)

    def read(rows):
        def send(req):
            assert req.url.params["reportName"] == "RPT_LICO_FN_CPD"
            return httpx.Response(
                200,
                json={"success": True, "result": {"data": rows, "pages": 1, "count": len(rows)}},
            )

        with exchange.client(httpx.MockTransport(send)) as c:
            return exchange.statements(c, {SHARE})

    assert read([record])[SHARE] == dict(
        period="2024-03-31", published=DAY, industry="制造", sales=130, roe=2.3, salesGrowth=-5
    )
    for bad in (
        [record, record],
        [record | {"NOTICE_DATE": "2100-01-01"}],
        [record | {"ISNEW": "0"}],
    ):
        with pytest.raises(Unavailable):
            read(bad)


def test_valuation_exact_index_header_units_and_no_backdating(monkeypatch, store):
    row = ["20240403", "000300", "沪深300指数", "", "", "", "12", "13", "2.1", "2.7"]
    sheet = SimpleNamespace(ncols=10, nrows=2, row_values=lambda i: row if i else valuation.HEADER)
    monkeypatch.setattr(
        valuation.xlrd, "open_workbook", lambda **k: SimpleNamespace(sheet_by_index=lambda i: sheet)
    )
    magic = bytes.fromhex("d0cf11e0a1b11ae1")
    item = valuation.csi_table(magic, "000300")
    assert (item["indexPE"], item["indexPE2"], item["indexYield"], item["indexYield2"]) == (
        12,
        13,
        2.1,
        2.7,
    )
    assert "indexPB" not in item
    assert store.save_values({"000300": item}) == 1
    assert store.save_values({"000300": item | {"valueDay": "2024-04-02"}}) == 0
    assert store.save_values({"000300": {k: v for k, v in item.items() if k != "indexPE"}}) == 0
    with pytest.raises(Problem):
        store.save_values({"NDX": item})
    with pytest.raises(Unavailable):
        valuation.csi_table(magic, "000905")
    sheet.ncols = 9
    with pytest.raises(Unavailable):
        valuation.csi_table(magic, "000300")
    with pytest.raises(Unavailable):
        valuation.sheet_url("../000300")
    assert store.details(A)["item"]["indexPE"] == 25
    assert not store.details(FIXED)["item"].get("indexPE")


def test_selected_fund_values_fetch_each_index_once_and_skip_unrelated_sources(store, monkeypatch):
    sync = Refresh(store, SimpleNamespace())
    calls = []
    as_of = date.fromisoformat(store.details(A)["item"]["valueDay"])

    def overseas(_, codes):
        calls.append(codes)
        return {
            "NDX": valuation.point("NDX", "纳指100", as_of, "dj", indexPE=28, indexPB=3),
            "H30269": valuation.point("H30269", "其他指数", as_of, "csi", indexPE=111),
        }

    monkeypatch.setattr(valuation, "overseas", overseas)
    monkeypatch.setattr(valuation, "cni_records", lambda *_: pytest.fail("unselected CNI request"))
    monkeypatch.setattr(valuation, "csi_record", lambda *_: pytest.fail("unselected CSI request"))
    sync.sync(None, "valuation", "etf", [A, B])
    assert calls == [{"NDX"}]
    assert store.details(C)["item"]["indexPE"] == 28
    assert "indexPE" not in store.details("512890.SH")["item"]
    with pytest.raises(Problem, match="股票指数"):
        sync.sync(None, "valuation", "etf", [FIXED])
    assert len(calls) == 1


def test_concurrent_refresh_cancel_and_resume_without_network(store, monkeypatch):
    entered = threading.Event()
    task = Refresh(store, SimpleNamespace())

    def run(*args):
        entered.set()
        task._check(5)

    monkeypatch.setattr(task, "sync", run)
    with pytest.raises(Problem):
        task.start("history", "stock", [A])
    task.start("history", "etf", [A])
    try:
        assert entered.wait(2)
        assert task.status()["running"]
        with pytest.raises(Problem, match="正在同步"):
            task.start("quotes", "stock", [])
        task.stop()
    finally:
        task.close()
    assert not task.status()["running"] and task.status()["phase"] == "更新已停止"
    monkeypatch.setattr(task, "sync", lambda *a: task._progress("测试", 1, 1, 1))
    task.start("quotes", "stock", [])
    task.thread.join(2)
    assert task.status()["phase"] == "更新完成" and task.status()["updated"] == 1


def test_public_store_rejects_symlinks_truncation_and_chart_rollback(store, tmp_path):
    import zlib

    with pytest.raises(Problem):
        unpack(zlib.compress(b"[]")[:-1])
    other = tmp_path / "another"
    other.mkdir()
    (other / "universe").symlink_to(store.root)
    with pytest.raises(Problem):
        Universe(other).state()
    before = store.details(A)
    s, c = series.build_chart(
        fund(), [bar("2024-04-02", 2), bar(DAY, 2)], None, STAMP, events=([], [])
    )
    with pytest.raises(Unavailable):
        store.save_charts([(s, c)])
    assert store.details(A) == before


def test_candidate_trials_use_shared_dates_actual_budget_and_fees(store):
    body = dict(candidates=[A, B, C], fixed=[FIXED], capital=100000)
    result = compare(Substitution(**body), store)
    assert result["weight"] == 50 and result["shortened"]
    assert result["start"].isoformat() == store.details(FIXED)["chart"]["rows"][1][0]
    for r in result["variants"]:
        assert r["sessions"] == result["sample"] and r["missing"] == 0
        assert r["trades"] > 2 and r["stats"]["fees"] > 0
        assert set(r["fingerprints"]) == {r["symbol"], FIXED}
        (part,) = r["study"]["parts"]
        assert part["frequency"] == "monthly" and [t["weight"] for t in part["targets"]] == [50, 50]
    free = compare(Substitution(**body, fee_bps=0, min_fee=0, slippage_bps=0), store)["variants"][0]
    assert free["stats"]["trade_cost"] == 0
    hold = compare(Substitution(**(body | {"fixed": []})), store)
    assert hold["weight"] == 100 and hold["variants"][0]["trades"] == 1
    for bad in (
        {"fixed": [A]},
        {"candidates": [A, FIXED], "fixed": []},
        {"candidates": [A, B], "fixed": [C]},
        {"capital": 10},
    ):
        with pytest.raises(Problem):
            compare(Substitution(**(body | bad)), store)


def test_screen_http_auth_safety_watch_and_real_draft(db):
    u = seed(db.folder)
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST) as client:
        for path in ["screen", "screen/list/etf", "screen/chart/" + SHARE]:
            assert client.get("/api/" + path).status_code == 401
        client.headers.update(AUTH)
        start = client.get("/api/state").json()["portfolio"]
        assert client.get("/api/screen/list/futures").status_code == 422
        assert client.get("/api/screen/chart/000000.SH").status_code == 422
        assert len(client.get("/api/screen/list/stock").json()["items"]) == 2
        assert client.get("/api/screen/chart/" + BEIJING).json()["item"]["industry"] == "机械设备"
        for url, code, other in [("screen", BEIJING, A), ("markets", C, SHARE)]:

            def star(who, value=True, prefix=url):
                return client.post(
                    "/api/" + prefix + "/watch", json=dict(symbol=who, watching=value)
                )

            assert star(other).status_code == 422
            assert (
                star(code).json() == [code]
                and star(code).json() == [code]
                and star(code, False).json() == []
            )
        for data in [
            dict(mode="quotes", kind="stock", symbols=[SHARE]),
            dict(mode="profiles", kind="stock"),
            dict(mode="profiles", kind="etf", symbols=[SHARE]),
            dict(mode="valuation", kind="etf", symbols=[A, A]),
            dict(mode="history", kind="etf", symbols=[SHARE]),
            dict(mode="history", kind="stock", symbols=[SHARE, SHARE]),
            dict(mode="history", kind="stock", symbols=["../data"]),
            dict(mode="buy", kind="stock"),
        ]:
            assert client.post("/api/screen/sync", json=data).status_code == 422
        req = dict(candidates=[A, B], fixed=[FIXED], capital="100000")
        trials = client.post("/api/screen/substitute", json=req)
        assert trials.is_success, trials.text
        first = trials.json()["variants"][0]
        assert not client.get("/api/lab").json()["series"]
        assert client.post("/api/screen/prepare", json={"symbols": [SHARE]}).status_code == 422
        assert client.post("/api/screen/prepare", json={"symbols": [A, A]}).status_code == 422
        for _ in range(2):
            assert client.post("/api/screen/prepare", json={"symbols": [A, FIXED]}).json() == {
                "issues": []
            }
        result = client.post("/api/lab/backtest", json=first["study"])
        assert result.is_success and result.json()["stats"] == first["stats"]
        assert first["fingerprints"][A] == History(db.folder).get(A)[1]["fingerprint"]
        assert not client.get("/api/lab").json()["studies"]
        assert client.get("/api/state").json()["portfolio"] == start
        assert u.details(A)["chart"]["rows"]


def test_history_quarters_cross_year_and_mismatched_reports_never_replace_data(store):
    assert exchange.reporting_periods("2024-06-30", 4) == [
        "2024-06-30",
        "2024-03-31",
        "2023-12-31",
        "2023-09-30",
    ]
    with pytest.raises(Unavailable):
        exchange.reporting_periods("2024-05-31")
    record = {
        "SECUCODE": SHARE,
        "ISNEW": "0",
        "REPORTDATE": "2024-03-31",
        "NOTICE_DATE": "2024-04-23",
        "PUBLISHNAME": "电气",
    } | dict.fromkeys(exchange.REPORT_FIELDS)
    record.update(TOTAL_OPERATE_INCOME=400)

    def data(req):
        assert "REPORTDATE=" in req.url.params["filter"]
        return httpx.Response(
            200, json=dict(success=True, result={"count": 1, "pages": 1, "data": [record]})
        )

    with exchange.client(httpx.MockTransport(data)) as c:
        assert exchange.statements(c, {SHARE}, quarter="2024-03-31")[SHARE]["sales"] == 400
        with pytest.raises(Unavailable):
            exchange.statements(c, {SHARE}, quarter="2024-06-30")
    before = store.details(SHARE)["reports"]
    assert len(before) == 3 and before[0]["period"] == "2024-09-30"
    with pytest.raises(Problem):
        store.save_quarter("2024-06-30", {A: before[1]})
    with pytest.raises(Problem):
        store.save_quarter("2024-06-30", {SHARE: before[2]})
    assert store.details(SHARE)["reports"] == before


def test_offline_stock_agent_does_not_request_private_instruments_or_network(db):
    from quantagent.jobs import read_run
    from quantagent.model import LocalModel
    from quantagent.worker import Worker

    seed(db.folder)
    worker = Worker(db, model=LocalModel(enabled=False), provider=SimpleNamespace())
    app = create_app(db, TOKEN, start_worker=False, worker=worker)
    with TestClient(app, base_url=HOST, headers=AUTH) as c:
        before = c.get("/api/state").json()
        req = dict(mode="stock", symbols=[BEIJING, SHARE], question="比较业绩与利润", online=False)
        for bad in [
            dict(symbols=[A]),
            dict(symbols=["999999.SZ"]),
            dict(symbols=[]),
            dict(online=True),
            dict(premium_limit=2),
        ]:
            assert c.post("/api/runs", json=req | bad).status_code == 422
        result = c.post("/api/runs", json=req)
        assert result.status_code == 202
        assert worker.once()
        with db.txn() as conn:
            out = read_run(conn, result.json()["id"])
        assert out["state"] == "done", out["error"]
        report = out["report"]
        assert report["calls"] == 0 and report["calculated"]
        assert report["sections"][0]["kind"] == "stock_earnings"
        assert {r["symbol"] for r in report["facts"]} == set(req["symbols"])
        assert all(r["source"] != "本地账本" for r in report["facts"])
        assert any("有效同行不足" in r["text"] for r in report["facts"])
        assert c.get("/api/state").json()["assets"] == before["assets"] == []
        assert c.get("/api/state").json()["portfolio"] == before["portfolio"]


def test_stock_industry_statistics_exclude_self_untraded_loss_mixed_days_and_foreign_currency():
    from quantagent import stock_review

    one = dict(
        kind="stock",
        symbol=SHARE,
        name="甲",
        industry="机械",
        currency="CNY",
        at=STAMP,
        period="2024-03-31",
        traded=True,
        pe=50,
        roe=3,
    )
    items = [one] + [one | dict(symbol=f"60001{i}.SH", pe=i, roe=2 * i) for i in range(1, 4)]
    extras = [
        dict(pe=-8),
        dict(currency="USD"),
        dict(traded=False),
        dict(industry="银行"),
        dict(at="2024-04-01"),
    ]
    items.extend(one | {"symbol": "600089.SH"} | e for e in extras)
    results = stock_review.peers(one, items)
    assert "3 只同行中位数 2.00" in results[0]["text"]
    assert "6 只同行" in results[1]["text"]
    r = one | dict(published=DAY, profit=9e8, profitGrowth=-2, salesGrowth=3)
    values = stock_review.earnings(r, {"2024-03-31": r, "2023-03-31": {"profit": 10e8}}, {})
    assert values[0]["level"] == "watch" and "营收增长" in values[0]["text"]
    assert "-1.00 亿元" in values[1]["text"]
