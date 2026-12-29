from datetime import date, datetime, timedelta
from decimal import Decimal as D

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from quantagent import funds as f
from quantagent.api import create_app
from quantagent.db import TZ, Problem, now, rows
from quantagent.fund_review import check_premium
from quantagent.history import Bar, Dividend, History, Series, Split
from quantagent.jobs import Request, Schedule, Task, change_task, enqueue, read_run, schedule_task
from quantagent.market import Unavailable
from quantagent.markets import MarketBook, plan_reference
from quantagent.model import LocalModel
from quantagent.worker import Worker
from tests.test_funds import THEN, A, feed, index_data, public
from tests.test_studies import AUTH, HOST, TOKEN, Provider

B = "513300.SH"


def store(m, prices, symbol=A, days=None, nav=None, **kwargs):
    days = days or [THEN.date() + timedelta(days=i) for i in range(len(prices))]
    bars = [
        Bar(day=d, open=p, close=p, high=p, low=p, volume=1000)
        for d, p in zip(days, prices, strict=True)
    ]
    s = Series(
        symbol=symbol,
        name="测试" + symbol[:6],
        bars=bars,
        fetched=now(),
        dividends=kwargs.get("dividends", []),
        splits=kwargs.get("splits", []),
    )
    m.prices.path.mkdir(exist_ok=True)
    m.prices._file(symbol).write_text(s.model_dump_json())
    if nav:
        m.save(
            "nav",
            symbol,
            f.NetWorth(
                symbol=symbol,
                fetched=now(),
                values=[
                    f.Observation(day=day, value=value)
                    for day, value in zip(days, nav, strict=False)
                    if value is not None
                ],
            ),
        )
    return s


def profile(m, symbol=A, fee="0.50", tracker="纳斯达克100指数"):
    p = f.Profile(
        symbol=symbol,
        fetched=now(),
        tracker=tracker,
        kind="ETF",
        full="测试ETF",
        fee=fee,
        custody=".1",
    )
    return m.save("profile", symbol, p)


@pytest.fixture
def book(db):
    return MarketBook(public(feed()), History(db.folder))


def test_plan_check_preserves_each_date_and_suppresses_conflicts_and_split_days():
    at = "2024-03-12T15:00:01+08:00"
    detail = dict(at=at, indicative=2.5, premium=dict(day="2024-03-08", pct=1.2))
    screen = dict(at=at, premium=2.4, traded=True, pairDay="2024-03-11", pair=1.1)
    checked = plan_reference(A, detail, screen)
    assert checked["snapshot"] is None and "参考折溢价" in checked["issues"][0]
    assert checked["premium"] == {"day": "2024-03-11", "pct": 1.1, "source": "筛选库"}
    detail["excluded"] = [date(2024, 3, 11)]
    checked = plan_reference(A, detail, screen)
    assert checked["premium"]["day"] == "2024-03-08"
    screen.update(pairDay="2024-03-08", at="2024-03-12T15:01:00+08:00")
    checked = plan_reference(A, detail, screen)
    assert checked["premium"] is None
    assert checked["snapshot"]["pct"] == 2.4
    assert checked["snapshot"]["source"] == "筛选库"
    assert plan_reference(A, {}, dict(screen, traded=False))["snapshot"] is None
    close = dict(end=date(2024, 3, 12), price=D("1.23"))
    assert plan_reference(A, close, dict(screen, price=1.21))["snapshot"] is None
    assert plan_reference(A, close, dict(screen, price=1.23))["snapshot"]["pct"] == 2.4
    assert (
        plan_reference(A, close, dict(screen, price=1.23, at="2024-03-12T13:00:00+08:00"))[
            "snapshot"
        ]
        is None
    )


def test_matched_price_nav_and_intraday_quote_never_cross_dates(book):
    first = THEN.date()
    days = [first - timedelta(days=2), first - timedelta(days=1)]
    store(book, [1, 1.05], days=days, nav=[0.90, None])
    assert book.quotes([A, A])["updated"] == [A + " · 行情快照"]
    x = book.inspect(A, detail=True)
    q = x["item"]
    assert q["day"] == first and q["end"] == days[1]
    assert q["price"] == D("1.1") and q["indicative"] == 10
    assert q["premium"]["day"] == days[0] and q["premium"]["close"] == D(1)
    assert q["premium"]["pct"] == pytest.approx(11.111111) and q["premium"]["rank"] is None
    assert x["bars"][-1]["premium"] is x["bars"][-1]["nav"] is None
    assert q["amount"] == D("10900") and q["volume"] == D(10000)
    assert q["issues"] and q["fetched"]["price"]


def test_snapshot_is_suppressed_when_stale_or_disagrees_with_close(book):
    d = THEN.date()
    book.save("quote", A, f.get_snapshot(book.provider, A))
    store(book, [1, 1.09], days=[d - timedelta(days=1), d])
    q = book.board()["items"][0]
    assert q["price"] == D("1.09") and q["iopv"] is None and "不符" in q["issues"][0]
    store(book, [1, 1.11])
    assert book.inspect(A)["item"]["indicative"] is None


def test_split_date_and_total_return_do_not_create_fake_premium(book):
    d = THEN.date()
    s = store(
        book,
        [2, 2, 1, 0.9, 1],
        nav=[2, 1, 1, 0.9, 1],
        splits=[Split(day=d + timedelta(days=1), ratio=2)],
        dividends=[Dividend(ex=d + timedelta(days=3), pay=d + timedelta(days=4), cash=0.1)],
    )
    x = book.inspect(A, detail=True)
    assert x["item"]["excluded"] == [s.bars[1].day]
    assert x["item"]["premium"]["max"] == 0 and x["item"]["premium"]["matched"] == 4
    assert x["bars"][1]["premium"] is None and x["bars"][1]["conversion"]
    assert x["bars"][2]["split"] == 2 and x["bars"][3]["cash"] == D(".1")
    assert [row["total"] for row in x["bars"][:4]] == [1, 1, 1, 1]
    assert x["bars"][4]["total"] == pytest.approx(1 / 0.9)
    original = s.model_dump(exclude={"bars": {"__all__": {"high", "low", "volume"}}})
    assert Series.model_validate(original).metadata()["fingerprint"] == s.metadata()["fingerprint"]
    with pytest.raises(ValidationError):
        Bar(day=d, open=2, close=1.9, high=1, low=0.8)
    with pytest.raises(ValidationError):
        Bar(day=d, open=2, close=1.9, volume=200, confirmed_volume=2)


def test_risk_metrics_exact_horizon_and_empirical_cdf(book):
    days = [date(2023, 6, 15) + timedelta(days=i) for i in range(252)]
    store(book, [100] * 250 + [90, 99], days=days, nav=[100] * 252)
    q = book.board()["items"][0]
    assert q["start"] == days[0] and q["first_entry"] == days[1]
    assert q["r250"] == q["r20"] == q["ytd"] == -1
    assert q["drawdown"] == -10
    assert q["volatility"] == pytest.approx((0.02 / 249 * 250) ** 0.5 * 100)
    assert q["premium"]["count"] == 250 and q["premium"]["rank"] == 0.8
    assert q["premium"]["min"] == -10 and q["premium"]["median"] == 0
    assert q["premium"]["start"] == days[2] and len(q["spark"]) == 31
    store(book, [100] * 250, days=days[:250])
    missing = book.inspect(A)["item"]
    assert missing["r250"] is missing["volatility"] is missing["drawdown"] is None


def test_cache_identity_permissions_and_partial_failure(book, tmp_path):
    store(book, [1, 1, 1], nav=[1, 1, 1])
    original = book.cached("nav", A)
    path = book._file("nav", A)
    assert path.stat().st_mode & 0o777 == 0o600
    assert book.path.stat().st_mode & 0o077 == 0
    for values in (original.values[:-1], original.values[1:]):
        with pytest.raises(Unavailable):
            book.save("nav", A, original.model_copy(update={"values": values}))
    assert book.cached("nav", A) == original
    with pytest.raises(Problem):
        book.save("nav", B, original)
    with pytest.raises(Problem):
        book.save("quote", A, original)
    with pytest.raises(Problem):
        book._file("nav", "../escape")
    with pytest.raises(Problem):
        book._file("reference", "../escape")
    store(book, [1, 1], B)
    wrong = book._file("nav", B)
    wrong.write_bytes(path.read_bytes())
    with pytest.raises(Problem):
        book.cached("nav", B)
    assert book.inspect(B)["item"]["nav"] is None
    wrong.unlink()
    outside = tmp_path / "unused"
    wrong.symlink_to(outside)
    with pytest.raises(Problem):
        book.save("nav", B, original.model_copy(update={"symbol": B}))
    assert not outside.exists()
    path.write_text("{bad")
    assert "缓存异常" in book.inspect(A)["item"]["issues"][0]
    book.save("nav", A, original)
    assert book.cached("nav", A) == original
    book.prices._file(B).write_text("bad")
    assert book.board()["invalid"] == [B]


def test_updates_keep_last_good_cache_and_distinguish_partial_success(book):
    store(book, [1, 1])
    result = book.refresh(A, history=False)
    assert result["updated"] == [A + " · 行情快照"] and len(result["issues"]) == 3
    q = book.cached("quote", A)
    book.provider = public(feed(THEN - timedelta(days=1)))
    assert "日期回退" in book.quotes([A])["issues"][0]
    assert book.cached("quote", A) == q
    book.provider = public("bad")
    assert not book.quotes([A])["updated"] and book.cached("quote", A) == q
    assert book.refresh(B)["issues"] and not book._file("quote", B).exists()


def test_batch_uses_one_index_lookup_and_hides_out_of_date_valuation(book):
    store(book, [1, 1])
    store(book, [1, 1], B)
    for symbol in (A, B):
        profile(book, symbol)
    calls = []

    class ValueProvider:
        def _get(self, url, params=None):
            calls.append(url)
            if url.endswith("/dj"):
                return index_data()
            raise Unavailable("暂缺历史")

    book.provider = ValueProvider()
    result = book.indicators([A, B, B])
    assert len(calls) == 2 and len(result["issues"]) == 1
    assert book.inspect(A)["item"]["ref"]["pe"] == 20
    assert book.inspect(B)["item"]["ref"]["pe"] == 20
    prices = [f.Observation(day=THEN.date(), value=2)]
    book.save("history", "NDX", f.Multiples(key="NDX", pe=prices, pb=prices, fetched=now()))
    data = book.inspect(A, detail=True)
    assert not data["multiples"] and "不一致" in data["item"]["issues"][-1]
    profile(book, B, tracker="不相关指数")
    assert book.inspect(B)["item"]["ref"] is None
    assert not book.indicators([B])["updated"]


def test_public_http_paths_are_authenticated_read_only_by_default(db):
    worker = Worker(db, LocalModel(enabled=False), Provider())
    app = create_app(db, TOKEN, worker=worker, start_worker=False)
    with TestClient(app, base_url=HOST) as h:
        assert h.get("/api/markets").status_code == 401
        assert h.get("/api/markets/plan").status_code == 401
        assert h.post("/api/markets/fund", json={"symbol": A}).status_code == 401
        h.headers.update(AUTH)
        assert h.get("/api/markets/plan").json() == []
        assert h.get("/api/markets/plan?strategy_id=../data").status_code == 422
        initial = h.get("/api/markets").json()
        assert not initial["items"]
        assert initial["starters"] == ["513100.SH", "518880.SH", "511010.SH", "512890.SH"]
        assert h.get("/api/markets/" + A).status_code == 422
        assert h.post("/api/markets/watch", json={"symbol": A, "watching": True}).status_code == 422
        for payload in ([], ["123456.SZ"], [A] * 41):
            assert h.post("/api/markets/quotes", json={"symbols": payload}).status_code == 422
        assert not worker.provider.calls
        item = {"symbol": "510300.SH"}
        # A missing provider for all secondary feeds must leave a usable daily-only endpoint.
        h.post("/api/lab/history", json=item).raise_for_status()
        before = len(worker.provider.calls)
        data = h.get("/api/markets").json()
        assert len(data["items"]) == 1 and not data["watch"]
        assert h.get("/api/markets/510300.SH").json()["bars"][-1]["close"] == "0.925"
        assert len(worker.provider.calls) == before
        for _ in range(2):
            assert h.post("/api/markets/watch", json={**item, "watching": True}).json() == [
                "510300.SH"
            ]
        assert h.get("/api/markets").json()["watch"] == ["510300.SH"]
        assert h.post("/api/markets/watch", json={**item, "watching": False}).json() == []
        assert h.post("/api/markets/indicators", json={"symbols": ["510300.SH"]}).json()["issues"]
        assert h.post("/api/markets/fund", json={"symbol": "../ledger"}).status_code == 422
    with db.txn() as c:
        for table in ["instruments", "entries", "accounts"]:
            assert not rows(c, "SELECT * FROM " + table)


def test_offline_agent_works_without_ledger_and_does_not_duplicate_index(db):
    class Block:
        def __getattr__(self, name):
            raise AssertionError(f"Unexpected network call to {name}")

    w = Worker(db, LocalModel(enabled=False), Block())
    for code, px, rate in ((A, 1.05, "0.5"), (B, 1.01, "0.2")):
        store(w.market, [1, px], symbol=code, nav=[1, 1])
        profile(w.market, code, rate)
    w.market.save("reference", "NDX", f.index_value(index_data(), "NDX"))
    with db.txn(write=True) as c:
        key = enqueue(c, Request(mode="etf", question="同日价差与费用", symbols=[A, B]))
    assert w.once()
    with db.txn() as c:
        r = read_run(c, key)
        assert r["state"] == "partial"  # Intentionally old fixture prices.
        report = r["report"]
        assert report["tools"] == ["etf_quote", "premium", "valuation", "comparison"]
        assert report["calculated"] and not report["calls"]
        assert sum("PE (TTM)" in fact["text"] for fact in report["facts"]) == 1
        assert len(report["sections"]) == 2
        assert "4.00 个百分点" in report["sections"][0]["text"]
        assert "30.00 元" in report["sections"][0]["text"]
        assert not rows(c, "SELECT * FROM instruments")
        assert not rows(c, "SELECT * FROM entries")


def test_comparison_omits_unequal_valuation_dates_and_non_peers(book):
    from quantagent.fund_review import comparison

    store(book, [1, 1], symbol=A, nav=[1, 1])
    store(book, [1, 1], symbol=B, nav=[1, None])
    for symbol in (A, B):
        profile(book, symbol)

    def spread():
        return any(
            "同日配对" in it["text"]
            for it in comparison([book.inspect(s, detail=True) for s in (A, B)])
        )

    assert not spread()
    store(book, [1, 1], symbol=B, nav=[1, 1])
    assert spread()
    profile(book, B, tracker="标准普尔500指数")
    assert not spread()


@pytest.mark.parametrize(
    "patch",
    [
        {"symbols": []},
        {"symbols": [A, A]},
        {"symbols": ["500000.SZ"]},
        {"symbols": ["ABC.US"]},
        {"symbols": [A, B], "online": True, "premium_limit": 3, "trigger": "above"},
        {"online": True},
        {"premium_limit": 0, "trigger": "below"},
        {"threshold": "1"},
        {"premium_limit": 2, "trigger": "above", "online": True, "parent": "x"},
    ],
)
def test_monitor_cannot_broaden_scope_or_access_accounts(patch):
    with pytest.raises(ValidationError):
        Request.model_validate({"mode": "etf", "symbols": [A]} | patch)


def test_trigger_uses_unrounded_rate_and_intraday_freshness():
    at = THEN.replace(hour=11)
    q = {"name": "ETF", "price": D("1.09999"), "at": at, "iopv": D(1)}
    assert not check_premium(q, "above", D(10), at)[0]
    assert check_premium(q, "below", D(10), at)[0]
    assert check_premium(q | {"price": D(".99")}, "below", D(-1), at)[0]
    with pytest.raises(Problem, match="30 分钟"):
        check_premium(q, "above", D(2), at + timedelta(minutes=31))
    with pytest.raises(Problem, match="当天"):
        check_premium(q, "above", D(2), at + timedelta(days=1))
    with pytest.raises(Problem, match="参考净值"):
        check_premium(q | {"iopv": None}, "above", D(2), at)


def test_scheduled_snapshot_alert_dedup_recovery_and_pause(db):
    at = datetime.now(TZ).replace(microsecond=0)
    w = Worker(db, LocalModel(enabled=False), public(feed(at)))
    store(w.market, [1, 1.05])
    with db.txn(write=True) as c:
        req = Request(mode="etf", symbols=[A], trigger="above", premium_limit="10", online=True)
        assert not req.use_model
        task = schedule_task(
            c, Task(title="提示", request=req, schedule=Schedule(frequency="weekdays"))
        )

    def check():
        with db.txn(write=True) as c:
            job = change_task(c, task, "run")
        assert w.once()
        with db.txn() as c:
            run = read_run(c, job)
            assert not rows(c, "SELECT * FROM entries")
            return run, rows(
                c, "SELECT * FROM alerts WHERE key=? AND resolved IS NULL", (f"task:{task}",)
            )

    run, alerts = check()
    assert run["state"] == "done" and run["report"]["triggered"]
    assert len(alerts) == 1 and "10.0000%" in alerts[0]["body"]
    _, again = check()
    assert [a["id"] for a in again] == [alerts[0]["id"]]
    w.market.provider = public(feed(at, **{"77": ""}))
    run, _ = check()
    assert run["state"] == "partial" and not run["report"]["triggered"]
    w.market.provider = public(feed(at, **{"77": "0.00", "78": "1.100"}))
    run, alerts = check()
    assert run["state"] == "done" and not alerts
    w.market.provider = public(feed(at))
    assert check()[1]
    with db.txn(write=True) as c:
        change_task(c, task, "pause")
        assert not rows(
            c, "SELECT * FROM alerts WHERE key=? AND resolved IS NULL", (f"task:{task}",)
        )


def test_model_selection_never_omits_other_requested_etf_risk(db):
    class SelectOne:
        available = True
        name = "test-selector"

        @staticmethod
        def ask(_system, _data, schema, **_kwargs):
            ids = [line.split()[0] for line in _data["可引用的证据"] if "最大回撤" in line]
            assert len(ids) == 4 and set(ids) <= set(schema["properties"]["challenge"]["enum"])
            return {"primary": [ids[-1]], "challenge": ids[-2], "followup": ids[0]}

    w = Worker(db, SelectOne(), public(""))
    codes = [A, B, "159941.SZ", "159660.SZ"]
    for code in codes:
        store(w.market, [1, 1.01, 1.04], symbol=code, nav=[1, 1, 1.01])
        profile(w.market, code)
    w.market.save("reference", "NDX", f.index_value(index_data(), "NDX"))
    with db.txn(write=True) as c:
        key = enqueue(c, Request(mode="etf", question="比较这四只 ETF 的收益与回撤", symbols=codes))
    assert w.once()
    with db.txn() as c:
        report = read_run(c, key)["report"]
        assert report["model_used"] and not report["calls"]
        group = report["sections"][0]
        assert group["kind"] == "comparison" and len(group["refs"]) == len(codes)
        assert all(code[:6] in group["text"] for code in codes)
        assert all(section["kind"] != "counter" for section in report["sections"])
        assert not rows(c, "SELECT * FROM instruments")
        assert not rows(c, "SELECT * FROM entries")


def test_etf_review_separates_valuations_notices_and_daily_quote_even_with_one_primary():
    from quantagent.fund_review import sections, signed
    from quantagent.research import fact, fmt

    assert signed(0.125) == "+0.13%" and fmt(-14.625, "%") == "-14.63%"
    rows = [
        fact("参考价", "腾讯行情") | {"id": "E1", "tool": "etf_quote"},
        fact("同日收盘", "天天基金净值") | {"id": "E2", "tool": "premium"},
        fact("风险提示", "公告", level="watch") | {"id": "E3", "tool": "premium"},
        fact("指数估值", "指数") | {"id": "E4", "tool": "valuation"},
        fact("费率", "基金资料") | {"id": "E5", "tool": "valuation"},
    ]
    selected = [
        {"kind": "view", "refs": ["E1"]},
        {"kind": "counter", "refs": ["E3"]},
        {"kind": "next", "refs": ["E4"]},
    ]
    got = sections(rows, "折溢价与估值复核", selected)
    assert [r["kind"] for r in got] == ["etf_quote", "premium", "valuation", "counter", "next"]
    assert got[2]["refs"] == ["E4"]
    assert sections(rows, "核对具体费率和规模")[0]["refs"] == ["E5"]
    assert sections(rows, "复核公告风险提示")[0]["refs"] == ["E3"]
    assert sections(rows, "其他事项", selected) == selected


def test_trailing_twelve_month_cash_distributions_are_as_of_ex_date(book):
    days = [date(2023, 2, 28) + timedelta(days=i) for i in range(367)]
    last = days[-1]
    assert last == date(2024, 2, 29)
    upcoming = last + timedelta(days=1)
    dividends = [
        Dividend(ex=day, pay=day + timedelta(days=2), cash="0.012")
        for day in (days[0], days[1], days[85], last, upcoming)
    ]
    store(book, [2] * len(days), days=days, dividends=dividends)
    detail = book.inspect(A, detail=True)
    d = detail["item"]["distribution"]
    assert d["start"] == days[1] and d["end"] == last
    assert d["complete"] and not d["converted"]
    assert d["cash"] == D("0.036") and d["count"] == 3 and d["ratio"] == 1.8
    assert d["latest"]["ex"] == last and d["pending"]["ex"] == upcoming
    assert detail["bars"][-1]["total"] == pytest.approx(1.006**3)
    for sample, splits in ((days[10:], []), (days, [Split(day=days[6], ratio="1.01")])):
        store(book, [2] * len(sample), days=sample, splits=splits, dividends=dividends)
        limited = book.inspect(A)["item"]["distribution"]
        assert limited["cash"] is limited["ratio"] is None
        assert limited["count"] == (3 if splits else None)
        assert limited["converted"] == bool(splits)
    store(book, [2] * len(days), days=days)
    empty = book.inspect(A)["item"]["distribution"]
    assert empty["count"] == empty["cash"] == empty["ratio"] == 0
    assert empty["latest"] is empty["pending"] is None


def test_agent_distinguishes_fund_cash_from_index_dividend_yield(db):
    w = Worker(db, LocalModel(enabled=False), public(""))
    days = [date(2023, 1, 1) + timedelta(days=i) for i in range(366)]
    events = [Dividend(ex=day, pay=day, cash="0.012") for day in (days[-1], date(2024, 1, 2))]
    store(w.market, [2] * len(days), days=days, dividends=events)
    profile(w.market)
    w.market.save("reference", "NDX", f.index_value(index_data(), "NDX"))
    with db.txn(write=True) as c:
        key = enqueue(c, Request(mode="etf", question="核对基金分红与指数股息率", symbols=[A]))
    assert w.once()
    with db.txn() as c:
        report = read_run(c, key)["report"]
        assert "distribution" in report["tools"] and not report["calls"]
        cash, index = report["sections"]
        assert cash["kind"] == "distribution" and "0.60%" in cash["text"]
        assert "2024-01-02" in cash["text"] and "未计入" in cash["text"]
        assert index["kind"] == "valuation" and "股息率" in index["text"]
        assert set(cash["refs"]).isdisjoint(index["refs"])
        assert not rows(c, "SELECT * FROM entries")


def test_etf_review_retains_important_bulletins_and_references_payouts(db):
    worker = Worker(db, LocalModel(enabled=False), public(""))
    store(worker.market, [1, 1.05], nav=[1, 1])
    day = THEN.date()
    notices = [
        f.Notice(day=day, title=s, code="AN20250101123456" + str(i))
        for i, s in enumerate(
            [
                "测试基金年度报告",
                "测试基金溢价风险提示",
                "测试基金溢价风险提示及临时停牌公告",
                "测试基金收益分配公告",
                "测试基金暂停申购公告",
            ]
        )
    ]
    with pytest.raises(ValidationError):
        f.Bulletin(symbol=A, fetched=now(), items=notices + [notices[0]])
    worker.market.save("notices", A, f.Bulletin(symbol=A, fetched=now(), items=notices))
    detail = worker.market.inspect(A, detail=True)
    assert detail["item"]["alert"]["code"] == notices[2].code
    assert detail["notices"][0]["topic"] == "溢价及停复牌相关公告"
    assert detail["notices"][-1]["topic"] == "申购赎回安排公告"
    with db.txn(write=True) as c:
        job = enqueue(c, Request(mode="etf", question="核实分红公告和停复牌", symbols=[A]))
    assert worker.once()
    with db.txn() as c:
        report = read_run(c, job)["report"]
        assert not report["calls"] and "announcements" in report["tools"]
        alerts = next(part for part in report["sections"] if part["kind"] == "notice")
        assert "临时停牌" in alerts["text"] and "收益分配" in alerts["text"]
        assert len(alerts["refs"]) == 3
        ids = [v["url"] for v in report["facts"] if v["id"] in alerts["refs"]]
        assert len(set(ids)) == len(ids)
        assert all(
            url.startswith("https://data.eastmoney.com/notices/detail/513100/") for url in ids
        )


def test_material_notice_is_included_even_if_model_chooses_other_evidence():
    from quantagent.fund_review import sections
    from quantagent.research import fact

    facts = [
        fact("同日折溢价", "基金净值") | {"id": "E1", "tool": "premium"},
        fact("暂停申购公告", "公告索引", level="watch") | {"id": "E2", "tool": "premium"},
    ]
    selected = [{"kind": "view", "refs": ["E1"]}]
    parts = sections(facts, "核对折溢价", selected)
    assert [p["refs"] for p in parts] == [["E1"], ["E2"]]


def test_fund_disclosures_match_report_dates_code_and_issuer_only(db):
    w = Worker(db, LocalModel(enabled=False), Provider())
    m = w.market
    third = "159941.SZ"
    bond = "511010.SH"
    old = "2023-12-31"
    quarter = "2024-03-31"

    def equity(s, when, stocks):
        store(m, [1, 1], s)
        p = profile(m, s)
        m.save("profile", s, p.model_copy(update={"kind": "指数型-股票"}))
        return m.save(
            "stocks",
            s,
            f.Disclosure(
                symbol=s,
                day=when,
                stocks=[f.Holding(code=code, name=name, weight=v) for code, name, v in stocks],
                fetched=now(),
            ),
        )

    a = equity(A, quarter, [("ABC", "测试甲", 5), ("001", "证券一", 3), ("GOOG", "谷歌", 2)])
    equity(B, quarter, [("ABC", "测试甲", 6), ("001", "证券二", 1), ("GOOGL", "谷歌", 2)])
    equity(third, old, [("ABC", "测试甲", 9)])
    store(m, [1, 1], bond)
    profile(m, bond, tracker="上证5年期国债指数")
    symbols = [A, B, third, bond]
    app = create_app(db, TOKEN, worker=w, start_worker=False)
    with TestClient(app, base_url=HOST) as h:
        path = "/api/markets/disclosures"
        assert h.post(path, json={"symbols": symbols}).status_code == 401
        h.headers.update(AUTH)
        for bad in ([A, A], [], [A] * 7):
            assert h.post(path, json={"symbols": bad}).status_code == 422
        data = h.post(path, json={"symbols": symbols}).json()
    assert not w.provider.calls
    assert len(data["skipped"]) == 1 and not data["skipped"][0]["missing"]
    first, older = data["groups"]
    assert first["day"] == quarter and [it["symbol"] for it in first["funds"]] == [A, B]
    assert first["shared"] == 1 and D(first["weight"]) == 5 and len(first["rows"]) == 5
    assert first["rows"][0]["code"] == "ABC"
    assert older["day"] == old and older["weight"] is None
    assert D(first["funds"][0]["total"]) == 10
    with pytest.raises(Unavailable):
        m.save("stocks", A, a.model_copy(update={"stocks": a.stocks[:1]}))
    with db.txn(write=True) as c:
        task = enqueue(c, Request(mode="etf", question="有哪些重仓证券重合", symbols=symbols))
    assert w.once()
    with db.txn() as c:
        result = read_run(c, task)["report"]
        assert "holdings" in result["tools"] and not result["calls"]
        assert "共有 1 只" in result["sections"][0]["text"]
        assert "5.00%" in result["sections"][0]["text"]
        assert any("报告期不同" in s for s in result["warnings"])
        for table in ("documents", "entries", "instruments"):
            assert not rows(c, "SELECT * FROM " + table)


def test_equity_disclosure_rejects_anomalies_and_wrong_code(book):
    q = {"day": "2024-03-31", "symbol": A, "fetched": now()}
    holding = f.Holding(code="X", name="样本", weight="60")
    for invalid in (
        {"stocks": [holding, holding]},
        {"stocks": [holding], "day": "2024-03-30"},
        {"stocks": [holding, holding.model_copy(update={"code": "Y"})]},
    ):
        with pytest.raises(ValidationError):
            f.Disclosure.model_validate(q | invalid)

    class Feed:
        def fetch(self, kind, asset):
            assert kind == "holdings" and asset["category"] == "etf"
            return [q | {"content": {"stocks": [holding]}}]

    assert f.disclosure(Feed(), A).stocks == [holding]
    with pytest.raises(Unavailable):
        f.disclosure(Feed(), B)
    store(book, [1, 1], A)
    assert book.disclosures([A])["skipped"][0]["missing"]
