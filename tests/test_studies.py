import json
import os
from datetime import date, datetime, timedelta
from decimal import Decimal as D

import pytest
from fastapi.testclient import TestClient

from quantagent import screen_series
from quantagent.api import create_app
from quantagent.db import TZ, Problem
from quantagent.history import History, parse_bars, parse_events, volume_queries
from quantagent.market import NET_WORTH, SINA, TENCENT, Unavailable
from quantagent.worker import Worker

CODE = "510300.SH"
HOST = "http://127.0.0.1:8765"
TOKEN = "test-only-local-capability"
AUTH = {"Authorization": "Bearer " + TOKEN}
DAY = "2024-04-01"
ITEM = {
    "name": "沪深 300 持有",
    "capital": "10000",
    "start": DAY,
    "end": "2024-04-03",
    "parts": [
        {
            "name": "第一条",
            "mode": "hold",
            "weight": 100,
            "targets": [{"symbol": CODE, "weight": 100}],
        }
    ],
}
HTML = """<title>测试(510300)基金分红送配</title>
<table class=cfxq><tr><th>年份</th><th>权益登记日</th><th>除息日</th><th>每10份分红</th><th>分红发放日</th></tr>
<tbody><tr><td>2024年</td><td>2024-04-01</td><td>2024-04-02</td><td>每10份派现金1.5000元</td><td>2024-04-03</td></tr></tbody></table>
<table class=fhxq><tr><th>年份</th><th>拆分折算日</th><th>拆分类型</th><th>拆分折算比例</th></tr>
<tbody><tr><td>2024年</td><td>2024-04-02</td><td>份额分拆</td><td>1:2.0000</td></tr></tbody></table>"""


class Provider:
    def __init__(self):
        self.bars = [
            {"day": f"2024-04-0{i}", "open": p, "high": p, "low": p, "close": p, "volume": "1000"}
            for i, p in enumerate(("2", "1.85", "0.925"), 1)
        ]
        self.html = HTML
        self.nav = None
        self.calls = []

    def fund_search(self, query):
        assert query == CODE
        return {"items": [{"symbol": CODE, "name": "测试"}]}

    def _get(self, url, params=None, raw=False):
        self.calls.append((url, params, raw))
        if url == SINA:
            assert params == {"symbol": "sh510300", "scale": 240, "ma": "no", "datalen": 2300}
            return self.bars
        if url == NET_WORTH + "/510300.js":
            start = int(datetime(2024, 4, 1, tzinfo=TZ).timestamp() * 1000)
            values = self.nav or [
                dict(x=start, y="2", unitMoney=""),
                dict(x=start + 86400000, y="0.925", unitMoney="分红、拆分", equityReturn=0),
            ]
            return (
                'var fS_code = "510300";var ishb = false;var Data_netWorthTrend = '
                + json.dumps(values)
                + ";"
            )
        assert url == "https://fundf10.eastmoney.com/fhsp_510300.html" and raw
        return self.html


class MixedTable(Provider):
    """A real failure mode: the correct page heading with another fund's rows."""

    def __init__(self, second):
        super().__init__()
        self.second = second
        self.html = HTML.replace("每10份派现金1.5000元", "每10份派现金1.4000元")

    def _get(self, url, params=None, raw=False):
        if url == SINA and params["datalen"] == screen_series.LENGTH:
            self.calls.append((url, params, raw))
            return self.bars
        if "fhsp_" in url and params:
            assert params == {"fundCode": CODE[:6]} and raw
            self.calls.append((url, params, raw))
            return self.second
        return super()._get(url, params, raw)


def test_screen_and_backtest_recheck_mismatched_events_with_the_same_nav_and_keep_sources(tmp_path):
    cache = History(tmp_path)
    clean = cache.refresh(Provider(), CODE)
    assert "?" not in clean["events_url"]
    source = MixedTable(HTML)
    refreshed = cache.refresh(source, CODE)
    assert refreshed["fingerprint"] == clean["fingerprint"]
    assert refreshed["events_url"].endswith("fhsp_510300.html?fundCode=510300")
    assert [params for url, params, _ in source.calls if "fhsp_" in url] == [
        None,
        {"fundCode": "510300"},
    ]
    assert sum(url.startswith(NET_WORTH) for url, *_ in source.calls) == 1
    saved, _ = cache.get(CODE)
    assert saved.events_by_code
    screen = MixedTable(HTML)
    entry = dict(symbol=CODE, listed=DAY, name="测试", kind="etf", cash=False)
    stats, chart = screen_series.download_chart(screen, entry, None)
    tape = screen_series.to_series(chart, entry | stats)
    assert tape.dividends == saved.dividends and tape.splits == saved.splits
    assert tape.metadata()["events_url"] == refreshed["events_url"]
    assert screen_series.sources(entry | stats)["基金分红与折算"] == refreshed["events_url"]
    assert sum(url.startswith(NET_WORTH) for url, *_ in screen.calls) == 1


@pytest.mark.parametrize(
    "bad, reason",
    [
        (HTML.replace("1.5000", "1.3000"), "重新核对后"),
        (HTML.replace("510300", "510500"), "代码不符"),
    ],
)
def test_unresolved_event_conflicts_never_overwrite_last_verified_prices(tmp_path, bad, reason):
    cache = History(tmp_path)
    ok = cache.refresh(Provider(), CODE)
    source = MixedTable(bad)
    with pytest.raises(Unavailable, match=reason):
        cache.refresh(source, CODE)
    assert sum("fhsp_" in url for url, *_ in source.calls) == 2
    assert cache.get(CODE)[1] == ok


def test_source_rejects_unknown_schemas_wrong_symbol_and_intraday():
    p = Provider()
    d, s = parse_events(HTML, CODE)
    assert d[0].cash == D("0.15000") and s[0].ratio == 2
    with pytest.raises(Unavailable):
        parse_events(HTML, "510500.SH")
    with pytest.raises(Unavailable):
        parse_events(HTML.replace("每10份分红", "每份分红"), CODE)
    at = datetime(2024, 4, 3, 15, 59, tzinfo=TZ)
    assert len(parse_bars(p.bars, at)) == 2
    assert len(parse_bars(p.bars, at.replace(hour=16))) == 3
    p.bars[0]["volume"] = "0"
    assert len(parse_bars(p.bars, at)) == 1
    p.bars[1]["low"] = "4"
    with pytest.raises(Problem):
        parse_bars(p.bars, at)


class CrossCheck(Provider):
    def __init__(self):
        super().__init__()
        self.bars[0].update(open="1.99", low="1.99", volume="0")
        self.rows = [[DAY, "1.99", "2", "2", "1.99", "83200.000"]]

    def _get(self, url, params=None, raw=False):
        if url == TENCENT:
            assert params == {"param": f"sh510300,day,{DAY},{DAY},640,"}
            if self.rows is None:
                raise Unavailable("备用源不可用")
            return {"code": 0, "data": {"sh510300": {"day": self.rows}}}
        return super()._get(url, params, raw)


def test_zero_volume_requires_matching_secondary_prices_and_dated_source(tmp_path):
    provider = CrossCheck()
    cache = History(tmp_path)
    meta = cache.refresh(provider, CODE)
    series, saved = cache.get(CODE)
    assert meta == saved and meta["count"] == 3
    assert series.bars[0].open == D("1.99")
    assert series.bars[0].confirmed_volume == D("83200")
    assert series.bars[1].confirmed_volume is None
    assert meta["volume_checks"][0]["days"] == [date.fromisoformat(DAY)]
    assert meta["volume_checks"][0]["url"].startswith(TENCENT + "?param=sh510300")
    for invalid in (
        None,
        [],
        provider.rows * 2,
        [[DAY]],
        [[DAY, "1.99", "2", "2.1", "1.99", "83200"]],
        [[DAY, "1.99", "2", "2", "1.99", "0"]],
    ):
        provider.rows = invalid
        with pytest.raises(Unavailable):
            cache.refresh(provider, CODE)
        assert cache.get(CODE)[1] == meta


def test_untraded_flat_day_filtered_and_duplicate_raw_bars_rejected():
    provider = CrossCheck()
    provider.rows = []
    provider.bars[0].update(open="2", low="2")
    at = datetime(2024, 4, 3, 16, 0, tzinfo=TZ)
    bars = parse_bars(provider.bars, at, provider=provider, symbol=CODE)
    assert [b.day.day for b in bars] == [2, 3]
    provider.bars.insert(0, provider.bars[0].copy())
    with pytest.raises(Unavailable, match="重复"):
        parse_bars(provider.bars, at, provider=provider, symbol=CODE)
    provider = Provider()
    provider.bars[-1]["volume"] = "0"
    assert len(parse_bars(provider.bars, at.replace(hour=15), provider=provider, symbol=CODE)) == 2
    assert not provider.calls


def test_volume_lookups_are_deduplicated_bounded_and_sorted():
    start = date(2022, 1, 1)
    days = [start + timedelta(days=n) for n in (600, 599, 0, 0)]
    groups = list(volume_queries("159915.SZ", days))
    assert [g[0] for g in groups] == [[start, days[1]], [days[0]]]
    assert groups[0][1]["param"].startswith("sz159915,day,2022-01-01,")


def test_failed_refresh_keeps_validated_cache_and_detects_local_corruption(tmp_path):
    p = Provider()
    cache = History(tmp_path)
    cached = cache.refresh(p, CODE)
    file = tmp_path / "history" / (CODE + ".json")
    assert not file.stat().st_mode & 0o077
    assert cached == cache.inventory()["series"][0]
    p.html = HTML.replace("1:2.0000", "1:1.0000")
    with pytest.raises(Problem):
        cache.refresh(p, CODE)
    p.html = HTML
    p.bars.pop()
    with pytest.raises(Problem, match="截止日回退"):
        cache.refresh(p, CODE)
    assert cached == cache.get(CODE)[1]
    file.write_text("{}")
    assert cache.inventory() == {"series": [], "invalid": [CODE]}
    with pytest.raises(Problem):
        cache.get("../../other")


def test_history_rechecks_equal_length_edits_with_identical_mtime(tmp_path):
    cache = History(tmp_path)
    cache.refresh(Provider(), CODE)
    path = cache.path / (CODE + ".json")
    old = path.stat()
    assert cache.get(CODE)[0].symbol == CODE
    wrong = path.read_bytes().replace(CODE.encode(), b"510301.SH")
    assert len(wrong) == old.st_size
    path.write_bytes(wrong)
    os.utime(path, ns=(old.st_atime_ns, old.st_mtime_ns))
    with pytest.raises(Problem, match="本地行情不可用"):
        cache.get(CODE)
    assert cache.inventory() == {"series": [], "invalid": [CODE]}


def previous_close():
    p = Provider()
    p.bars.insert(0, {**p.bars[0], "day": "2024-03-29"})
    return p


def test_auth_offline_simulation_studies_crud_and_ledger_isolation(db):
    worker = Worker(db)
    worker.provider = p = previous_close()
    with TestClient(
        create_app(db, TOKEN, start_worker=False, worker=worker), base_url=HOST
    ) as client:
        assert client.get("/api/lab").status_code == 401
        client.headers.update(AUTH)
        state = client.get("/api/state").json()
        assert client.get("/api/lab").json() == {
            "series": [],
            "invalid": [],
            "studies": [],
            "equity_ready": False,
            "optimization_ready": False,
        }
        assert client.post("/api/lab/history", json={"symbol": "../"}).status_code == 422
        assert client.post("/api/lab/backtest", json=ITEM).status_code == 422
        assert not p.calls
        assert client.post("/api/lab/history", json={"symbol": CODE}).is_success
        res = client.post("/api/lab/backtest", json=ITEM)
        assert res.is_success, res.text
        # A 2% limit, minimum commission and slippage are reserved before the first open.
        assert res.json()["trades"][0]["quantity"] == 4800
        assert res.json()["stats"]["ending"] == "9993.08"
        assert len(res.json()["events"]) == 2
        assert len(p.calls) == 3
        saved = client.post("/api/lab/studies", json=ITEM).json()
        assert saved["version"] == 1
        assert client.post("/api/lab/studies", json=ITEM).status_code == 422
        single = "/api/lab/studies/" + saved["id"]
        pair = ITEM | {
            "name": "组合一",
            "parts": [ITEM["parts"][0] | {"name": n, "weight": 50} for n in ["A", "B"]],
        }
        assert client.post("/api/lab/studies", json=pair).is_success
        assert client.put(single + "?version=1", json=pair).status_code == 422
        update = client.put(single + "?version=1", json=ITEM | {"capital": "2500"})
        assert update.json()["version"] == 2
        assert client.put(single + "?version=1", json=ITEM).status_code == 422
        assert client.request("DELETE", single + "?version=1", json={}).status_code == 422
        assert client.request("DELETE", single + "?version=2", json={}).is_success
        remaining = client.get("/api/lab").json()["studies"]
        assert len(remaining) == 1 and remaining[0]["study"]["capital"] == "10000"
        final = client.get("/api/state").json()
        for k in ("portfolio", "strategies", "notes", "assets", "tasks"):
            assert state[k] == final[k]


def test_agent_replays_local_inputs_flags_changes_and_never_contacts_provider(db):
    from pydantic import ValidationError

    from quantagent.jobs import Request, enqueue, read_run
    from quantagent.model import LocalModel

    provider = previous_close()
    metadata = History(db.folder).refresh(provider, CODE)
    payload = {"study": ITEM, "fingerprints": {CODE: metadata["fingerprint"]}}
    worker = Worker(db, model=LocalModel(enabled=False), provider=provider)
    with pytest.raises(ValidationError):
        Request(mode="backtest", experiment=payload, online=True)
    with pytest.raises(ValidationError):
        Request(mode="backtest", experiment={**payload, "fingerprints": {}})

    def review(exp):
        with db.txn(write=True) as c:
            key = enqueue(c, Request(mode="backtest", question="检查滑点", experiment=exp))
        assert worker.once()
        with db.txn() as c:
            return read_run(c, key)

    result = review(payload)
    assert result["state"] == "done", result["error"]
    report = result["report"]
    assert report["calls"] == 0 and report["calculated"]
    assert report["tools"] == ["replay", "positions", "passive", "periods", "costs", "feeds"]
    assert "滑点" in report["sections"][0]["text"]
    assert any("9,993.08" in f["text"] for f in report["facts"])
    assert len(provider.calls) == 3
    failed = review({**payload, "fingerprints": {CODE: "0" * 64}})
    assert failed["state"] == "failed" and "行情与这次回测不一致" in failed["error"]


def test_agent_split_sample_and_component_overlap_use_historical_data_only(db):

    from quantagent.jobs import Request, enqueue, read_run
    from quantagent.model import LocalModel

    p = previous_close()
    first = date(2024, 4, 1)
    extra = []
    for n in range(3, 250):
        d = first + timedelta(days=n)
        if d.weekday() < 5:
            extra.append({**p.bars[-1], "day": str(d)})
    p.bars += extra
    metadata = History(db.folder).refresh(p, CODE)
    pair = ITEM | {
        "end": extra[-1]["day"],
        "parts": [
            {**ITEM["parts"][0], "name": name, "weight": 50} for name in ("第一条", "第二条")
        ],
    }
    request = Request(
        mode="backtest", experiment={"study": pair, "fingerprints": {CODE: metadata["fingerprint"]}}
    )
    with db.txn(write=True) as c:
        key = enqueue(c, request)
    assert Worker(db, model=LocalModel(enabled=False)).once()
    with db.txn() as c:
        report = read_run(c, key)["report"]
        assert not c.execute("select 1 from entries").fetchone()
    assert any("同时持有" in f["text"] for f in report["facts"])
    assert any("前后两段" in f["text"] for f in report["facts"])


def test_malformed_and_disappearing_rows_do_not_replace_a_working_cache(tmp_path):
    import re

    cache = History(tmp_path)
    source = Provider()
    source.bars.extend({**source.bars[-1], "day": f"2024-04-0{i}"} for i in [4, 5])
    meta = cache.refresh(source, CODE)
    original = source.bars.copy()
    for broken in [
        original[:-2] + original[-1:],
        original[1:],
        original[:2] + [original[1]] + original[2:],
        list(reversed(original)),
    ]:
        source.bars = broken
        with pytest.raises(Problem):
            cache.refresh(source, CODE)
        assert meta == cache.get(CODE)[1]
    source.bars = original
    for html in [
        re.sub(
            r"<tbody>.*?</tbody>", "<tbody><tr><td>暂无分红信息!</td></tr></tbody>", HTML, count=1
        ),
        HTML.replace("1:2.0000", "未确定"),
        HTML.replace("每10份派现金", "每100份派现金"),
        HTML.replace("2024-04-03", "2024-04-01"),
    ]:
        source.html = html
        with pytest.raises(Problem):
            cache.refresh(source, CODE)
        assert meta == cache.get(CODE)[1]


def test_rolling_refresh_preserves_early_dates_and_rejects_broken_joins(tmp_path):
    import re

    source = Provider()
    source.html = re.sub(
        r"<tbody>.*?</tbody>", "<tbody><tr><td>暂无分红信息!</td></tr></tbody>", HTML, count=1
    )
    source.html = re.sub(
        r"<tbody><tr><td>2024年.*?</tbody>",
        "<tbody><tr><td>暂无拆分信息!</td></tr></tbody>",
        source.html,
    )
    original = [
        {**source.bars[0], "day": str(date(2013, 1, 2) + timedelta(days=i))} for i in range(2302)
    ]
    cache = History(tmp_path)
    source.bars = original[:2300]
    source.nav = [
        dict(x=int(datetime(2013, 1, 2, tzinfo=TZ).timestamp() * 1000), y="2", unitMoney="")
    ]
    before = cache.refresh(source, CODE)
    source.bars = original[1:2301]
    after = cache.refresh(source, CODE)
    assert (
        before["start"] == after["start"]
        and after["count"] == 2301
        and before["fingerprint"] != after["fingerprint"]
    )
    source.bars = [
        {**row, "high": "20", "low": "20", "open": "20", "close": "20"} for row in original[2:]
    ]
    with pytest.raises(Problem, match="衔接"):
        cache.refresh(source, CODE)
    assert cache.get(CODE)[1] == after


def test_studies_survive_restore_and_parallel_edits_do_not_lose_user_work(db, tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    from quantagent.__main__ import restore
    from quantagent.db import Database
    from quantagent.studies import Study, save, studies

    single = Study.model_validate(ITEM)
    multiple = Study.model_validate(
        ITEM
        | {
            "name": "独立组合",
            "parts": [ITEM["parts"][0] | {"name": label, "weight": 50} for label in ["A", "B"]],
        }
    )
    with db.txn(write=True) as c:
        original = save(c, single)
        save(c, multiple)
    barrier = Barrier(2)

    def attempt(value):
        barrier.wait(timeout=5)
        try:
            with db.txn(write=True) as c:
                change = single.model_copy(update={"capital": D(value)})
                save(c, change, original["id"], original["version"])
                return value
        except Problem as error:
            assert "其他页面" in str(error)
            return None

    with ThreadPoolExecutor(2) as pool:
        accepted = [v for v in pool.map(attempt, ["70001", "70002"]) if v]
    assert len(accepted) == 1
    History(db.folder).refresh(Provider(), CODE)
    backup = tmp_path / "isolated.sqlite3"
    db.backup(backup)
    restore(backup, tmp_path / "roundtrip")
    other = Database(tmp_path / "roundtrip")
    with db.txn() as c, other.txn() as copy:
        assert studies(c) == studies(copy)
        records = studies(copy)
        assert len(records) == 2 and not copy.execute("SELECT 1 FROM entries").fetchone()
        assert (
            next(t for t in records if t["id"] == original["id"])["study"]["capital"] == accepted[0]
        )
        assert not (other.folder / "history").exists()


def test_saved_review_compares_costs_without_copying_real_positions(db):
    from quantagent.studies import Study
    from quantagent.study_review import Review

    meta = History(db.folder).refresh(previous_close(), CODE)
    study = Study.model_validate(ITEM | {"parts": [ITEM["parts"][0] | {"mode": "rebalance"}]})
    check = Review(db.folder, study, {CODE: meta["fingerprint"]})
    check.replay()
    assert "相差 +0.00 个百分点" in check.passive()[0]["text"]
    assert any("首次建仓" in r["text"] for r in check.allocation())
