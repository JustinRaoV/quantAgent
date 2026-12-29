"""The simulator can update public history and research designs, never the live ledger."""

import io
import shutil
import tarfile
import threading

import h5py
import numpy as np
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from quantagent.api import create_app
from quantagent.db import Problem
from quantagent.equity import archive, sources
from quantagent.equity.archive import DATA, LISTED, MANIFEST, NO_PRINT, TRADED, matrices
from quantagent.equity.builder import FIELDS, cross_check, vector, write_column
from quantagent.equity.service import Library, pinned
from quantagent.jobs import Request, enqueue, read_run
from quantagent.model import LocalModel
from quantagent.worker import Worker
from tests.equity_seed import CODES, ETF, seed
from tests.test_api import HEADERS, HOST, TOKEN
from tests.test_equity import mandate, pick

ROOT = "/api/lab/equity"


def request(key):
    return dict(
        study=mandate(pick(buffer=2), [(ETF, 30)], start="2022-05-04").model_dump(mode="json"),
        fingerprint=key,
    )


def test_workspace_requires_login_no_missing_history_fallback(db):
    with TestClient(create_app(db, TOKEN, start_worker=False), base_url=HOST) as c:
        for url in (ROOT, ROOT + "/studies", ROOT + "/sync"):
            assert c.get(url).status_code == 401
        assert c.post(ROOT + "/replay", json={}).status_code == 401
        assert c.post(ROOT + "/diagnostics", json={}).status_code == 401
        assert c.post(ROOT + "/verify", json={}).status_code == 401
        assert (
            c.post(
                ROOT + "/sync", headers={**HEADERS, "origin": "https://example.com"}, json={}
            ).status_code
            == 403
        )
        c.headers.update(HEADERS)
        assert not c.get("/api/lab").json()["equity_ready"]
        assert c.get(ROOT).json()["summary"] is None
        response = c.post(ROOT + "/replay", json=request("e" * 64))
        assert response.status_code == 422 and "尚无" in response.text


def test_replay_returns_ranked_and_filtered_names_and_cannot_write_ledger(db):
    key = seed(db.folder)
    with TestClient(create_app(db, TOKEN, start_worker=False), base_url=HOST, headers=HEADERS) as c:
        before = c.get("/api/state").json()
        for _ in range(2):
            resp = c.get(ROOT)
            assert resp.headers["Cache-Control"] == "no-store"
            assert resp.json()["summary"]["fingerprint"] == key
        assert c.get("/api/lab").json()["equity_ready"]
        payload = request(key)
        s = c.post(ROOT + "/replay", json=payload)
        assert s.is_success, s.text
        trace = s.json()
        assert trace["fingerprint"] == key
        assert trace == c.post(ROOT + "/replay", json=payload).json()
        diagnostic = c.post(ROOT + "/diagnostics", json=payload).json()
        assert diagnostic["fingerprint"] == key
        assert len(diagnostic["periods"]) == len(trace["cycles"]) - 1
        for j, row in enumerate(diagnostic["periods"]):
            assert row["size"] == trace["cycles"][j]["screen"]["eligible"]
            assert row["end"] == trace["cycles"][j + 1]["signal"]
        assert c.post(ROOT + "/diagnostics", json=request("e" * 64)).status_code == 422
        split = c.post(ROOT + "/verify", json=payload | {"until": "2023-05-13"}).json()
        assert split["run_id"] == trace["run_id"] and split["ok"]
        assert split["early"]["end"] == "2023-05-12"
        assert split["later"]["start"] == "2023-05-15"
        assert (
            c.post(ROOT + "/verify", json=request("f" * 64) | {"until": "2023-05-01"}).status_code
            == 422
        )
        for cycle in trace["cycles"][::4]:
            r = c.post(
                ROOT + "/signal", json=payload | dict(signal=cycle["signal"], prior=cycle["prior"])
            ).json()
            assert r["eligible"] == len(r["rows"])
            assert sum(map(len, r["removed"].values())) + r["eligible"] == r["pool"]
            assert [x for x in r["rows"] if x["selected"]] == [
                x for x in cycle["screen"]["rows"] if x["selected"]
            ]
        assert c.post(ROOT + "/signal", json=payload | {"signal": "2023-07-02"}).status_code == 422
        assert c.post(ROOT + "/replay", json=request("a" * 64)).status_code == 422
        assert c.post(ROOT + "/replay", json=payload | {"execute": True}).status_code == 422
        # The ETF-only API and the monthly trading/account routes cannot accept a mixed study.
        assert c.post("/api/lab/backtest", json=payload["study"]).status_code == 422
        uri = ROOT + "/studies"
        item = payload["study"]
        saved = c.post(uri, json=item)
        assert saved.status_code == 201 and saved.json()["version"] == 1
        assert c.post(uri, json=item).status_code == 422
        row = uri + "/" + saved.json()["id"] + "?version="
        updated = c.put(row + "1", json=item | {"name": "第二版"})
        assert updated.json()["version"] == 2
        assert c.put(row + "1", json=item).status_code == 422
        assert c.request("DELETE", row + "1", json={}).status_code == 422
        assert c.get(uri).json() == [updated.json()]
        assert not c.get("/api/lab").json()["studies"]
        assert c.request("DELETE", row + "2", json={}).is_success
        assert c.get(uri).json() == []
        after = c.get("/api/state").json()
        for name in ("portfolio", "strategies", "notes", "assets", "tasks"):
            assert before[name] == after[name]


def test_agent_replays_only_the_exact_pinned_market(db, monkeypatch):
    key = seed(db.folder)
    worker = Worker(db, model=LocalModel(enabled=False))

    def forbid(*args, **kwargs):
        pytest.fail("agent replay reached a remote data source")

    monkeypatch.setattr("httpx.Client.send", forbid)

    def run(fingerprint):
        args = dict(study=request(key)["study"], fingerprints={"PANEL": fingerprint})
        with db.txn(write=True) as c:
            job = enqueue(c, Request(mode="backtest", question="检查调仓", experiment=args))
        assert worker.once()
        with db.txn() as c:
            return read_run(c, job)

    with pytest.raises(ValidationError):
        Request(
            mode="backtest",
            experiment=dict(study=request(key)["study"], fingerprints={CODES[0]: key}),
        )
    result = run(key)
    assert result["state"] == "done", result["error"]
    r = result["report"]
    assert r["calls"] == 0 and r["tools"] == [
        "replay",
        "positions",
        "passive",
        "periods",
        "costs",
        "feeds",
    ]
    facts = " ".join(f["text"] for f in r["facts"])
    for phrase in ("参与排名", "可能有事后挑选", "样本内", "滑点", "排队", "Rank IC"):
        assert phrase in facts
    assert run("f" * 64)["state"] == "failed"


def test_panel_pin_and_mutation_are_detected_even_when_cached(tmp_path):
    key = seed(tmp_path)
    lib = Library(tmp_path)
    assert len(lib.market(key).assets) == len(CODES)
    assert not lib.market().close.flags.writeable
    with pytest.raises(Problem):
        pinned(tmp_path, "0" * 64)
    p = lib.root / key / DATA
    with p.open("r+b") as f:
        f.write(b"x")
    with pytest.raises(Problem, match="校验"):
        lib.market()
    assert not lib.catalog()["summary"]
    (lib.root / "current").write_text("../escape")
    with pytest.raises(Problem, match="索引"):
        lib.market()


def test_same_tick_panel_checks_and_stable_revision_reuse(tmp_path, monkeypatch):
    p = tmp_path / DATA
    p.write_bytes(b"test")
    # Reproduce a clock tick where *both* timestamps stay constant, even on APFS.
    fixed = p.lstat()
    now = fixed.st_ctime_ns + 2_000_000
    monkeypatch.setattr(archive, "time_ns", lambda: now)
    lstat = type(p).lstat
    monkeypatch.setattr(type(p), "lstat", lambda file: fixed if file == p else lstat(file))
    key = archive.file_revision(p)
    assert archive.file_revision(p) == key
    p.write_bytes(b"next")
    assert archive.file_revision(p) != key
    with p.open("ab") as stream:
        stream.truncate(2_000_001)
    fixed = lstat(p)
    assert archive.file_revision(p) != archive.file_revision(p)
    now = fixed.st_ctime_ns + 2_000_000_000
    assert archive.file_revision(p) == archive.file_revision(p)


def test_library_rejects_symlinks_and_corrupted_manifest(tmp_path):
    key = seed(tmp_path)
    folder = tmp_path / "equity" / key
    data = folder / DATA
    moved = tmp_path / "data"
    data.rename(moved)
    data.symlink_to(moved)
    with pytest.raises(Problem):
        pinned(tmp_path)
    data.unlink()
    moved.rename(data)
    doc = folder / MANIFEST
    doc.write_text(doc.read_text().replace("甲银行", "changed"))
    with pytest.raises(Problem, match="清单"):
        pinned(tmp_path)


def test_refresh_cancel_failure_and_retry_preserve_working_panel(tmp_path, monkeypatch):
    key = seed(tmp_path)
    lib = Library(tmp_path)
    entered = threading.Event()
    proceed = threading.Event()

    def wait(work, step, previous):
        assert previous["source"] == "offline"
        entered.set()
        assert proceed.wait(5)
        step("next")

    monkeypatch.setattr(shutil, "disk_usage", lambda *_: type("Usage", (), {"free": 10**11})())
    monkeypatch.setattr(sources, "download", wait)
    assert lib.start()["running"] and entered.wait(5)
    with pytest.raises(Problem, match="已经"):
        lib.start()
    assert lib.market().fingerprint == key
    lib.stop()
    proceed.set()
    lib.thread.join(5)
    assert "已停止" in lib.status()["phase"]

    def damage(*_):
        raise Problem("分段不完整")

    monkeypatch.setattr(sources, "download", damage)
    lib.start()
    lib.thread.join(5)
    assert "分段不完整" in lib.status()["error"]
    monkeypatch.setattr(sources, "download", lambda *_: None)
    lib.start()
    lib.thread.join(5)
    assert "最新" in lib.status()["phase"]
    assert not list(lib.root.glob(".import-*"))
    assert pinned(tmp_path).fingerprint == key


def test_refresh_does_not_replace_unrelated_files(tmp_path):
    key = seed(tmp_path)
    lib = Library(tmp_path)
    lib.market()
    marker = lib.root / key / "unrelated"
    marker.write_text("private")
    folder = tmp_path / "work"
    verified = folder / "verified"
    folder.mkdir()
    shutil.copytree(lib.root / key, verified, ignore=shutil.ignore_patterns("unrelated"))
    with pytest.raises(Problem, match="其他资料"):
        lib._publish(folder, verified, key)
    assert marker.read_text() == "private" and pinned(tmp_path).fingerprint == key


def test_bundle_whitelist_ignores_pickles_paths_and_rejects_links(tmp_path):
    def pack(bad=False):
        with tarfile.open(tmp_path / "input.bz2", "w:bz2") as tar:
            for name in [*sources.ACCEPT, "../escape", "instruments.pk"]:
                doc = tarfile.TarInfo(name)
                doc.size = 2
                if bad and name == "stocks.h5":
                    doc.type = tarfile.SYMTYPE
                    doc.linkname = "../escape"
                    doc.size = 0
                tar.addfile(doc, io.BytesIO(b"{}"))

    pack(True)
    with pytest.raises(Problem, match="成员"):
        sources.extract(tmp_path, lambda *_: None)
    pack()
    sources.extract(tmp_path, lambda *_: None)
    assert {p.name for p in tmp_path.iterdir()} == set(sources.ACCEPT) | {"input.bz2"}


def test_membership_includes_retirements_excludes_future_ipos_and_unifies_renames():
    def row(s, listed, **data):
        return dict(symbol=s, name="甲", kind="stock", board="沪市主板", listed=listed, **data)

    old = row("601360.SH", "2011-01-01")
    dead = row("600001.SH", "2017-08-01", exit="2020-10-01")
    new = row("600002.SH", "2024-01-02")
    trans = {
        "601313.XSHG": dict(
            event="code_change",
            successor="601360.XSHG",
            effective_date="2018-02-28",
            share_conversion_ratio=1,
        )
    }
    assets = sources.directory([new, dead, old], "2022-01-01", trans)
    assert len(assets) == 2 and assets[0] == dead and assets[1]["previous"]["symbol"] == "601313.SH"
    assert sources.directory([dead], "2019-01-01", {})[0].get("exit") is None
    with pytest.raises(Problem):
        sources.directory([old, old], "2020-01-01", {})
    with pytest.raises(Problem):
        sources.directory([dead], "2021-01-01", trans)


def test_import_fails_on_missing_interior_session_or_external_hdf5_link(tmp_path):
    from collections import Counter

    code = "600001.XSHG"
    ref = np.array([20240102, 20240103, 20240104, 20240105])
    asset = dict(kind="stock", listed="2024-01-02", symbol="600001.SH")
    panel = matrices(None, (4, 1))
    with h5py.File(tmp_path / "prices.h5", "w") as prices:
        prices["foreign"] = h5py.ExternalLink("irrelevant.h5", "/")
        with pytest.raises(Problem, match="外部链接"):
            vector(prices, "foreign")
        for name in ("st_stock_days", "suspended_days", "split_factor", "dividends"):
            prices.create_group(name)
        prices["st_stock_days"][code] = np.array([], dtype=int)
        files = {
            "stocks": prices,
            **{
                name: prices[name]
                for name in ("st_stock_days", "suspended_days", "split_factor", "dividends")
            },
        }
        raw = np.ones(4, dtype=[(f, "i8" if f == "datetime" else "f8") for f in FIELDS])
        raw["datetime"] = ref * 1000000
        prices[code] = raw[[0, 2, 3]]

        def write():
            write_column(files, ref, np.arange(4), asset, 0, panel, [], Counter(), [])

        with pytest.raises(Problem, match="缺口"):
            write()
        del prices[code]
        raw["volume"][2] = 0
        prices[code] = raw[:3]
        with pytest.raises(Problem, match="缺口"):
            write()
        asset["exit"] = "2024-01-08"
        write()
        assert panel["flags"][:, 0].tolist() == [
            LISTED | TRADED,
            LISTED | TRADED,
            LISTED | NO_PRINT,
            LISTED | NO_PRINT,
        ]
        assert panel["close"][-1, 0] == 10000 and panel["opening"][-1, 0] == 0
        raw["close"][2] = 1.2345
        raw["limit_up"][0] = 1.0999
        prices[code][:] = raw[:3]
        write()
        assert panel["close"][-1, 0] == 12345 and panel["upper"][0, 0] == 11000
        raw["open"][1] = 1.005
        prices[code][:] = raw[:3]
        with pytest.raises(Problem, match="交易单位"):
            write()


def test_rights_are_not_free_shares_or_known_prior_to_announcement():
    from collections import Counter

    raw = np.array([(11, 11), (10, 10)], dtype=[("close", "f8"), ("prev_close", "f8")])
    offer = dict(
        EX_DIVIDEND_DATE="2022-02-03",
        FIRST_NOTICE_DATE="2022-01-01",
        PLACING_RATIO=2,
        ISSUE_PRICE=5,
    )
    unresolved = {1}
    records = {}
    args = (
        records,
        np.array([20220202, 20220203]),
        [offer],
        np.ones(2),
        raw,
        unresolved,
        Counter(),
    )
    cross_check(*args)
    assert records[1]["subscription"] == 0.2 and not unresolved and "split" not in records[1]
    offer["FIRST_NOTICE_DATE"] = "2022-06-01"
    with pytest.raises(Problem):
        cross_check(*args)


def test_joint_etf_event_requires_post_conversion_notice_and_reconciles_price(tmp_path):
    from decimal import Decimal as D

    from quantagent.equity.broker import Book, Lot
    from quantagent.equity.builder import rights, total_returns
    from tests.equity_seed import sample

    code = "159922.XSHE"
    at = np.array([20241129, 20241202])
    with h5py.File(tmp_path / "fund.h5", "w") as f:
        d = f.create_group("dividends")
        s = f.create_group("split_factor")
        d[code] = np.array(
            [(20241202, 20241203, 1.292, 10.0, 20241116, 20241129)],
            dtype=[
                ("ex_dividend_date", "i8"),
                ("payable_date", "i8"),
                ("dividend_cash_before_tax", "f8"),
                ("round_lot", "f8"),
                ("announcement_date", "i8"),
                ("book_closure_date", "i8"),
            ],
        )
        s[code] = np.array(
            [(20241202000000, 2.5)], dtype=[("ex_date", "i8"), ("split_factor", "f8")]
        )
        div, ratios, events = rights(f, code, at, False)
        assert events[1]["cash_after_split"] and div[1] == pytest.approx(2.5 * 0.1292)
        raw = np.array([(6.159,), (2.374,)], dtype=[("close", "f8")])
        assert total_returns(raw, div, ratios)[1] == pytest.approx(
            (2.374 + 0.1292) * 2.5 / 6.159 - 1
        )
        tape = sample()
        book = Book(mandate(), tape)
        book.lots[ETF] = [Lot(tape.dates[46], 101)]
        tape.actions[48][ETF] = events[1]
        book.begin(48)
        assert book.shares(ETF) == 253
        assert book.pending() == D("32.69")
        assert book.events[1]["shares"] == 253
        d["159001.XSHE"] = d[code]
        s["159001.XSHE"] = s[code]
        with pytest.raises(Problem, match="实施公告"):
            rights(f, "159001.XSHE", at, False)


def test_independent_archive_replay_rejects_bad_returns_yields_and_lifetimes():
    from quantagent.equity.integrity import inspect_panel
    from tests.equity_seed import sample

    m = sample()
    assert inspect_panel(m)["verified"]["sessions"] == len(CODES) * len(m.dates)
    m.close[50:, 2] = 90000
    m.change[50, 2] = -0.1
    m.meta["actions"] = [dict(i=50, col=2, cash="1", pay=str(m.dates[51]))]
    m.actions[50][2] = m.meta["actions"][0]
    m.summary["checks"]["dividends"] = 1
    with pytest.raises(Problem, match="日收益"):
        inspect_panel(m)
    m.change[50, 2] = 0
    with pytest.raises(Problem, match="股息率"):
        inspect_panel(m)
    for n, d in enumerate(m.dates):
        if 0 <= (d - m.dates[50]).days < 365:
            m.trailing[n, 2] = 100 / 9
    assert inspect_panel(m)["verified"]["dividends"] == 1
    m.flags[40, 0] = 0
    with pytest.raises(Problem, match="在市范围"):
        inspect_panel(m)


def test_public_page_retries_transient_only(monkeypatch):
    import httpx

    from quantagent import exchange

    calls = []
    queue = [502, 503, 200, 404]

    def respond(request):
        code = queue.pop(0)
        calls.append(code)
        return httpx.Response(code, request=request, content=b"test")

    monkeypatch.setattr(exchange.time, "sleep", lambda _: None)
    with exchange.client(transport=httpx.MockTransport(respond)) as client:
        assert exchange.read_source(client, exchange.SSE, {}) == b"test"
        with pytest.raises(httpx.HTTPStatusError):
            exchange.read_source(client, exchange.SSE, {})
    assert calls == [502, 503, 200, 404]


def test_supplement_pages_reject_a_duplicate_and_missing_count(monkeypatch):
    import json

    from quantagent import exchange

    entry = dict(SECUCODE="000001.SZ", EX_DIVIDEND_DATE="2022-10-14")
    reply = dict(count=2, pages=1, data=[entry, entry])
    monkeypatch.setattr(
        exchange, "read_source", lambda *_: json.dumps(dict(success=True, result=reply))
    )
    with pytest.raises(Problem, match="重复"):
        sources.supplements(lambda: None)
    reply["data"] = [entry]
    with pytest.raises(Problem, match="缺页"):
        sources.supplements(lambda: None)


def test_cash_entitlement_conflict_blocks_only_on_effective_day():
    from collections import Counter

    raw = np.array([(11, 11), (10, 10)], dtype=[("close", "f8"), ("prev_close", "f8")])
    mismatch = dict(EX_DIVIDEND_DATE="2023-07-04", NOTICE_DATE="2023-06-29", PRETAX_BONUS_RMB=3)
    records = {1: {"cash": "0.4"}}
    unresolved = set()
    counts = Counter()
    cross_check(
        records, np.array([20230703, 20230704]), [mismatch], np.ones(2), raw, unresolved, counts
    )
    assert counts["cash_mismatches"] == 1 and unresolved == {1}
    assert records[1]["unresolved"]


def test_szse_reconcile_uses_historical_code_and_same_day_close_only():
    from collections import Counter

    from quantagent.equity.builder import reconcile_closes

    head = [
        "交易日期",
        "证券代码",
        "证券简称",
        "前收",
        "开盘",
        "最高",
        "最低",
        "今收",
        "涨跌幅（%）",
        "成交量(万股)",
    ]
    day = "2015-07-17"
    row = [day, "000022", "历史名称", "6.2", "6.3", "6.7", "5.8", "6.55", "5.64", "1,800.12"]
    table = sources.stock_closes([head, row], day)
    assert list(table) == ["000022.SZ"]
    key = 20150717
    asset = dict(symbol="001872.SZ", previous=dict(symbol="000022.SZ", until="2018-12-26"))
    raw = np.array(
        [(6.3, 6.7, 5.8, 6.51, 18001203)],
        dtype=[(f, "f8") for f in ("open", "high", "low", "close", "volume")],
    )
    c = Counter()
    reconcile_closes(asset, np.array([key]), raw, {key: table}, c)
    assert raw["close"][0] == 6.55 and raw["volume"][0] == 18001203
    assert c["sz_price_fixes"] == c["sz_price_checks"] == 1
    with pytest.raises(Problem, match="日期"):
        sources.stock_closes([head, row], "2016-12-07")
    with pytest.raises(Problem, match="重复"):
        sources.stock_closes([head, row, row], day)
    raw["open"] = 6.4
    with pytest.raises(Problem, match="不符"):
        reconcile_closes(asset, np.array([key]), raw, {key: table}, c)


def test_issued_shares_are_not_an_entitlement_and_a_future_notice_is_not_usable(monkeypatch):
    from quantagent.equity.builder import retail_shares
    from quantagent.equity.placements import PLACEMENTS

    for (code, ex), (issued, multiple, published, notice) in PLACEMENTS.items():
        at = np.array([ex])
        splits = np.array([float(issued)])
        actions = {0: {"split": issued}} if issued != "1" else {}
        retail_shares(code, at, splits, actions)
        event = actions[0]
        assert event["notice"] == published and notice in event["source"]
        assert bool(event.get("unresolved")) == (multiple is None)
        assert splits[0] == float(event.get("split", "1")) == float(multiple or 1)
        if code == "000410":
            assert issued == "2.2" and "split" not in event
        if code == "000564":
            assert issued == "3.2035714" and event["split"] == "3.1898786"
    monkeypatch.setitem(
        PLACEMENTS, ("000001", 20231009), ("1", "1", "2023-10-10", "AN202310101111111111")
    )
    with pytest.raises(Problem, match="公告"):
        retail_shares("000001", np.array([20231009]), np.ones(1), {})
