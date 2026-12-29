"""Immutable filing history, vendor chronology, recovery, and authenticated local API."""

import json

import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from quantagent.api import create_app
from quantagent.db import Problem
from quantagent.equity import disclosures as d
from quantagent.equity import filings
from quantagent.equity import financial_store as store
from quantagent.equity import vintages as v
from quantagent.equity.asof import History
from quantagent.equity.service import Library, current, pinned
from quantagent.equity.vintages import (
    CAPITAL,
    CLOSE,
    CORRECTION,
    NOTICE,
    OBSERVED,
    PIT,
    PROVIDER,
    empty,
)
from tests.equity_seed import CODES, sample, seed
from tests.financial_seed import install, observations
from tests.test_api import HEADERS, HOST, TOKEN
from tests.test_equity import mandate, pick

URL = "/api/lab/equity"


def fake(code=CODES[0], day="2023-04-10", actual="2023-04-13", changed="2023-04-11"):
    dates = dict(SECUCODE=code, NOTICE_DATE=day, UPDATE_DATE=changed)
    return {
        "calendar": {
            code: dict(
                ACTUAL_PUBLISH_DATE=actual,
                APPOINT_DATE="2023-03-01",
                INFO_CODE="AN2023041201234567",
            )
        },
        "income": {
            code: dict(
                **dates,
                OPERATE_INCOME=2500,
                TOTAL_OPERATE_INCOME=2600,
                OPERATE_COST=800,
                NETPROFIT=500,
                PARENT_NETPROFIT=470,
                DEDUCT_PARENT_NETPROFIT=450,
                OPERATE_PROFIT=710,
                BASIC_EPS=0.47,
                MANAGE_EXPENSE=100,
                RESEARCH_EXPENSE=56,
            )
        },
        "balance": {
            code: dict(
                **dates,
                TOTAL_ASSETS=9600,
                TOTAL_LIABILITIES=4800,
                TOTAL_CURRENT_ASSETS=3100,
                TOTAL_CURRENT_LIAB=1500,
                INVENTORY=100,
            )
        },
        "begin": {
            code: dict(
                SECUCODE=code,
                REPORT_DATE="2021-12-31",
                NOTICE_DATE="2022-03-10",
                UPDATE_DATE="2022-04-01",
                TOTAL_ASSETS=6400,
            )
        },
        "cash": {code: dict(**dates, NETCASH_OPERATE=720, SALES_SERVICES=2600)},
        "summary": {code: dict(**dates, BPS=4.8, WEIGHTAVG_ROE=11.2)},
    }


def combine(tables, old=None, end=20231231):
    return d.quarter(
        20221231,
        empty(0) if old is None else old,
        tables,
        {CODES[0].encode(): [(20230301, 0, 2000), (20221231, 0, 1000)]},
        end,
    )


def test_normalize_chinese_statement_values_when_all_sources_are_public():
    out = combine(fake())
    assert len(out) == 1
    r = out[0]
    assert r["published"] == r["known"] == 20230413
    assert r["matched"] and r["source"] == PROVIDER and r["document"] == b"AN2023041201234567"
    assert r["share_day"] == 20221231
    for k, x in dict(
        parent=470,
        core=450,
        eps=0.47,
        cash=720,
        roe=11.2,
        sales=2500,
        gross=1700,
        gross_margin=68,
        admin_cost=6,
        debt=50,
        current=31 / 15,
        quick=2,
        shares=1000,
        equity=4800,
        roa_ytd=6.25,
        asset_turn=0.325,
        begin_known=20220401,
    ).items():
        assert r[k] == pytest.approx(x), k
    assert np.isnan(r["sales_cost"])
    assert len(combine(fake(), end=20230412)) == 0


@pytest.mark.parametrize("section", ["income", "balance", "cash", "summary"])
def test_last_input_controls_the_usable_date_including_late_comparatives(section):
    t = fake()
    t[section][CODES[0]]["UPDATE_DATE"] = "2023-09-20 00:00:00"
    assert not len(combine(t, end=20230919))
    r = combine(t)[0]
    assert r["published"] == 20230413 and r["known"] == 20230920
    assert r["source"] == CORRECTION and not r["document"]
    t[section][CODES[0]]["UPDATE_DATE"] = None
    assert not len(combine(t))
    t[section][CODES[0]].update(UPDATE_DATE="2023-04-01", CURRENCY="USD")
    assert not len(combine(t))


def test_no_appointment_inference_and_no_reports_without_dates_or_future_links():
    t = fake(actual=None)
    r = combine(t)[0]
    assert not r["matched"] and r["known"] == 20230411 and r["published"] == 20230410
    assert not r["document"]
    t["income"][CODES[0]]["NOTICE_DATE"] = None
    assert not len(combine(t))
    assert filings.date_key("2024-02-29 00:00:00") == 20240229
    assert not filings.date_key("2023-02-29")
    assert not d.document({"INFO_CODE": "AN202312300123456789"}, 20231229)
    assert not d.document({"INFO_CODE": "../../file"}, 20231229)
    with pytest.raises(Problem):
        d.number({"BPS": True}, "BPS")
    with pytest.raises(Problem):
        d.number({"BPS": float("inf")}, "BPS")


def test_later_snapshot_must_not_suppress_an_intermediate_provider_version():
    first = combine(fake())
    first["source"] = PIT
    later = first.copy()
    later["known"] = 20231101
    later["eps"] = 0.55
    feed = fake(changed="2023-09-01")
    feed["income"][CODES[0]]["BASIC_EPS"] = 0.49
    a = combine(feed, first)
    b = combine(feed, np.r_[later, first])
    assert sorted(b["known"]) == [20230413, 20230901, 20231101]
    assert sorted(a["eps"]) == sorted(b["eps"][b["known"] <= 20230901]) == [0.47, 0.49]
    feed["income"][CODES[0]]["BASIC_EPS"] = 0.47
    assert len(combine(feed, first)) == 1
    feed["calendar"][CODES[0]]["ACTUAL_PUBLISH_DATE"] = "2023-04-21"
    assert not len(combine(feed, first, end=20230420))


def test_skipped_provider_row_cannot_send_its_own_annual_balance_to_the_next_issuer():
    first = combine(fake())
    first["source"] = PIT
    same = fake(changed="2023-07-01")
    other = fake(code=CODES[1])
    other["begin"][CODES[1]]["UPDATE_DATE"] = "2023-04-26"
    tables = {k: same[k] | other[k] for k in same}
    out = combine(tables, first)
    assert len(out) == 2
    second = out[out["code"] == CODES[1].encode()][0]
    assert second["begin_known"] == 0
    assert all(np.isnan(second[k]) for k in ("begin_assets", "roa_ytd", "asset_turn"))
    assert second["parent"] == 470 and second["assets"] == 9600
    assert not second["share_day"] and np.isnan(second["equity"])


def test_kangmei_verified_amendment_not_applied_to_the_original_annual_eps():
    # Annual report 2017 p.7. Correction notice 2019-026 and the auditor's comparison.
    code = "600518.SH"
    originals = empty(1)
    originals["code"] = code
    originals["period"] = 20171231
    originals["published"] = originals["known"] = 20180426
    originals["source"] = PIT
    originals["eps"] = 0.784
    originals["roe"] = 14.02
    originals["parent"] = 4100926148.57
    tables = fake(code, day="2018-04-26", actual="2018-04-26", changed="2019-04-30")
    tables["income"][code].update(
        OPERATE_INCOME=17578618640.06, BASIC_EPS=0.388, PARENT_NETPROFIT=2149836281.41
    )
    tables["summary"][code].update(WEIGHTAVG_ROE=14.02)
    a = d.quarter(20171231, originals, tables, {}, 20190429)
    b = d.quarter(20171231, originals, tables, {}, 20190430)
    assert len(a) == 1 and len(b) == 2 and a.tobytes() == b[:1].tobytes()
    assert list(b["known"]) == [20180426, 20190430]
    assert list(b["eps"]) == [0.784, 0.388] and list(b["roe"]) == [14.02, 7.68]
    assert list(b["sales"]) == [26476970977.57, 17578618640.06]
    assert all(b["document"]) and np.isnan(b["bps"][1])
    # A different upstream number cannot trigger the issuer-specific reconciliation.
    tables["income"][code]["BASIC_EPS"] = 0.41
    assert d.quarter(20171231, originals, tables, {}, 20190430)["roe"][1] == 14.02


def test_silent_changes_have_observation_time_and_no_existing_value_is_overwritten():
    old = combine(fake())
    first = old.tobytes()
    a = old.copy()
    a["parent"] = 1
    newer = d.append_only(old, a, 20231012, sealed=20231001)
    assert len(newer) == 2 and old.tobytes() == newer[:1].tobytes() == first
    assert (
        newer[1]["source"] == OBSERVED
        and newer[1]["known"] == 20231012
        and not newer[1]["document"]
    )
    assert len(d.append_only(newer, a, 20231130, sealed=20231120)) == 2
    a["parent"] = 3
    assert len(d.append_only(newer, a, 20231012, sealed=20231001)) == 2
    result = d.append_only(newer, a, 20231130, sealed=20231120)
    assert list(result["known"]) == [20230413, 20231012, 20231130]
    assert list(result["parent"]) == [470, 1, 3]
    missing = old.copy()
    missing["code"] = CODES[2]
    r = d.append_only(result, missing, 20231203, sealed=20231201)
    assert r[-1]["known"] == 20231203 and r[-1]["source"] == OBSERVED
    official = a.copy()
    official["known"] = 20231210
    official["parent"] = 4
    r = d.append_only(result, official, 20231215, sealed=20231201)
    assert r[-1]["known"] == 20231210


def test_capital_changes_deduplicate_and_silent_revisions_do_not_backdate():
    x = dict(SECUCODE=CODES[0], END_DATE="2026-10-12", NOTICE_DATE="2026-10-10", TOTAL_SHARES=1e6)
    assert not len(d.changes([x], 20261011))
    assert not len(d.changes([x | {"NOTICE_DATE": None}], 20261015))
    assert not len(d.changes([x | {"END_DATE": "2026-09-30"}], 20261015))
    old = d.changes([x, x], 20261015)
    assert len(old) == 1
    with pytest.raises(Problem, match="冲突"):
        d.changes([x, x | {"TOTAL_SHARES": 2e6}], 20261015)
    new = d.changes([x | {"TOTAL_SHARES": 2e6}], 20261031)
    result = d.append_only(old, new, 20261111, shares=True, sealed=20261031)
    assert result["notice"].tolist() == [20261010, 20261111]
    assert result[-1]["source"] == OBSERVED
    assert d.basis(d.capital_map(result), CODES[0].encode(), 20261031, 20261110) == (20261012, 1e6)
    assert d.basis(d.capital_map(result), CODES[0].encode(), 20261031, 20261111) == (20261012, 2e6)
    assert not d.basis(d.capital_map(result), b"689009.SH", 20261031, 20261111)[0]


def test_report_paging_is_complete_and_cannot_mix_reporting_periods(monkeypatch):
    monkeypatch.setattr(filings.time, "sleep", lambda n: None)
    cal = "2023-03-31"
    a = dict(SECUCODE=CODES[0], REPORT_DATE=cal, ACTUAL_PUBLISH_DATE="2023-04-16", INFO_CODE="")

    def read(_, url, params):
        assert url == filings.REPORT and params["reportName"] == "RPT_PUBLIC_BS_APPOIN"
        assert (
            "ACTUAL_PUBLISH_DATE" in params["columns"] and "APPOINT_DATE" not in params["columns"]
        )
        return json.dumps(
            dict(
                success=True,
                result=dict(
                    count=2, pages=2, data=[a | dict(SECUCODE=CODES[params["pageNumber"] - 1])]
                ),
            )
        )

    monkeypatch.setattr(filings.exchange, "read_source", read)

    def collect():
        return list(filings.rows(None, "calendar", cal, lambda: None))

    assert len(d.by_code(collect())) == 2
    a["REPORT_DATE"] = "2024-03-31"
    with pytest.raises(Problem, match="不匹配"):
        collect()
    with pytest.raises(Problem, match="重复"):
        d.by_code([a, a])
    with pytest.raises(Problem, match="行业"):
        list(filings.rows(None, "financial_cash", cal, lambda: None, sector=["x"]))


def test_reader_verifies_binary_layout_and_historical_shares():
    fields = list(v.MAPPING.values()) + ["extra_item"]
    ids = {k: i for i, k in enumerate(fields)}
    block = np.zeros((len(ids), 2), dtype=v.ITEM)
    block["field"] = np.arange(1, len(ids) + 1)[:, None]
    block["day"] = [20230420, 20230423]
    block["quarter"] = [202204, 202301]
    block["value"][:] = 2
    block[ids["extra_item"]]["value"] = 10
    head = b"QLPITD2\x00" + bytes(64)
    cap = np.array(
        [
            (CODES[0], 20221231, 0, 1000, CLOSE, b""),
            (CODES[0], 20230331, 0, 2000, CLOSE, b""),
            (CODES[0], 20230401, 0, 9000, CLOSE, b""),
        ],
        dtype=CAPITAL,
    )

    def parse():
        return v.snapshot_rows(head + block.tobytes(), CODES[0], ids, cap)

    out = parse()
    assert list(out["shares"]) == [1000, 2000]
    assert list(out["parent"]) == [12, 12]
    assert list(out["sales"]) == list(out["cash"]) == [2000, 4000]
    assert list(out["cash_debt"]) == [200, 200]
    block[3, 1]["day"] = 20230424
    with pytest.raises(Problem, match="版本"):
        parse()
    block["day"][:, 1] = 20230331
    with pytest.raises(Problem, match="可见"):
        parse()
    with pytest.raises(Problem, match="布局"):
        v.snapshot_rows(b"bad", CODES[0], ids, cap)


def test_range_downloader_accepts_only_the_expected_source_bytes(tmp_path):
    ok = httpx.Response(206, content=b"abcd", headers={"Content-Range": f"bytes 1-4/{v.SIZE}"})

    def get(response):
        with httpx.Client(transport=httpx.MockTransport(lambda req: response)) as session:
            return v._part(session, 1, 5, lambda: None)

    assert bytes(get(ok)) == b"abcd"
    for r in (
        httpx.Response(206, content=b"abcd"),
        httpx.Response(200, content=b"abcd"),
        httpx.Response(302, headers={"location": "https://example.com/x"}),
        httpx.Response(302, headers={"location": "http://huggingface.co/file"}),
        httpx.Response(206, headers={"Content-Range": f"bytes 1-4/{v.SIZE}"}, content=b"ab"),
    ):
        with pytest.raises(Problem):
            get(r)
    target = tmp_path / "untrusted"
    target.write_bytes(b"not a zip")
    with pytest.raises(Problem, match="校验"):
        v.snapshot(target, lambda: None)
    (tmp_path / "indicators.part").symlink_to(target)
    with pytest.raises(Problem):
        v.download(tmp_path, lambda: None)
    assert target.read_bytes() == b"not a zip"


def test_quarter_cache_reloads_torn_or_stale_binary(tmp_path):
    rows, _ = observations()
    key = "2022-12-31"

    def wrong():
        pytest.fail("expected a cache hit")

    assert store._cache(tmp_path, key, lambda: rows).tobytes() == rows.tobytes()
    assert store._cache(tmp_path, key, wrong).tobytes() == rows.tobytes()
    path = tmp_path / (key + ".part")
    path.write_bytes(path.read_bytes()[:-5])
    assert len(store._cache(tmp_path, key, lambda: rows[:2])) == 2
    path.unlink()
    path.symlink_to(tmp_path / "other")
    with pytest.raises(Problem, match="分段"):
        store._cache(tmp_path, key, wrong)


def test_disclosures_leave_three_year_ttm_history_before_first_signal():
    quarters = store.periods("2026-11-30")
    assert len(quarters) == 67
    assert quarters[-1] == "2010-03-31"
    # At the 2015-12-31 close the latest quarterly filing is generally Q3.
    # Its three-year base is FY11 plus 9M12 minus 9M11, all as known at that close.
    assert {"2011-09-30", "2011-12-31", "2012-09-30"} <= set(quarters)
    assert store.periods("2026-09-30")[0] == "2026-06-30"
    assert store.periods("2026-11-30", "2026-08-31")[-1] == "2024-09-30"


@pytest.mark.parametrize(
    "col,val",
    [
        ("known", 20170424),
        ("published", 20170301),
        ("period", 20170330),
        ("share_day", 20170425),
        ("source", 7),
        ("matched", 2),
        ("eps", float("inf")),
        ("begin_known", 20171231),
        ("shares", 0),
        ("code", b"000001.SH"),
        ("document", b"link"),
    ],
)
def test_reject_bad_financial_archive(col, val):
    r, c = observations()
    store.validate(r, c)
    r[0][col] = val
    with pytest.raises(Problem):
        store.validate(r, c)


def test_duplicate_first_version_and_unannounced_capital_are_refused():
    r, c = observations()
    with pytest.raises(Problem, match="重复"):
        store.validate(np.r_[r, r[:1]], c)
    c[1]["source"] = NOTICE
    with pytest.raises(Problem, match="股本"):
        store.validate(r, c)
    c[1]["notice"] = 20230901
    c[1]["shares"] = float("nan")
    with pytest.raises(Problem, match="股本"):
        store.validate(r, c)
    r[0]["known"] = r[0]["period"]
    with pytest.raises(Problem):
        History(sample(), r, c, {})


def test_market_fingerprint_pins_both_datasets_and_falls_back_safely(tmp_path):
    price = seed(tmp_path)
    library = Library(tmp_path)
    assert library.market().fingerprint == price
    key = install(tmp_path)
    combined = library.market().fingerprint
    assert combined != price and combined != key
    with pytest.raises(Problem):
        pinned(tmp_path, price)
    report = store.verify(tmp_path, library.market())
    assert (
        report["fingerprint"] == key and report["matched_stocks"] == 12 and report["retired"] == 1
    )
    root = tmp_path / store.ROOT
    r, c, info = store.load(root, key)
    assert not r.flags.writeable and not c.flags.writeable
    assert info["additional"] == 1
    with pytest.raises(Problem):
        store.load(root, "../escape")
    path = root / key / store.FILES[0]
    with path.open("r+b") as file:
        file.write(b"xyz")
    with pytest.raises(Problem):
        library.market(combined)
    data = library.catalog()["summary"]
    assert data["fingerprint"] == price and data["financial"] is None and data["financial_error"]
    with pytest.raises(Problem):
        store.verify(tmp_path, library.market())
    (root / "current").write_text("../../file")
    assert library.market().financial is None
    assert library.catalog()["summary"]["financial_error"]


def test_stale_writer_or_failed_refresh_cannot_publish(tmp_path, monkeypatch):
    seed(tmp_path)
    key = install(tmp_path)
    root = tmp_path / store.ROOT
    tape = pinned(tmp_path)
    r, c = observations()
    path = tmp_path / "work"
    path.mkdir()
    k = store.write(path, r, c, "2024-06-20", "2024-06-30")
    with pytest.raises(Problem, match="其他进程"):
        store.install(root, path, k, tape, lambda *a: None, None)
    assert current(root) == key

    def broken(*a, **kw):
        raise Problem("模拟数据源故障")

    monkeypatch.setattr(store, "build", broken)
    library = Library(tmp_path)
    library.start(financial=True)
    library.thread.join(3)
    assert not library.status()["running"] and library.status()["error"]
    assert current(root) == key and library.market().fingerprint == tape.fingerprint


def test_authenticated_research_api_does_not_mutate_ledger(db):
    price = seed(db.folder)
    key = install(db.folder)
    with TestClient(create_app(db, TOKEN, start_worker=False), base_url=HOST) as client:
        for endpoint in ("financials", "profile", "evidence", "exposures", "chronology"):
            url = URL + "/" + endpoint
            assert client.post(url, json={}).status_code == 401
            assert (
                client.post(
                    url, json={}, headers=HEADERS | {"origin": "https://example.com"}
                ).status_code
                == 403
            )
        client.headers.update(HEADERS)
        before = client.get("/api/state").json()
        meta = client.get(URL).json()["summary"]
        assert meta["financial"]["fingerprint"] == key and meta["price_fingerprint"] == price
        fp = meta["fingerprint"]
        study = mandate(
            pick("pe_ttm", bounds=[dict(field="roe", scale="percentile", minimum=15)]), [(12, 30)]
        ).model_dump(mode="json")
        common = dict(fingerprint=fp, signal="2023-07-07", field="pe_ttm")
        q = common | dict(study=study)
        result = client.post(URL + "/profile", json=q)
        assert result.status_code == 200 and result.headers["Cache-Control"] == "no-store"
        screen = result.json()
        assert screen["distribution"]["valid"] == 12 and screen["screen"]["eligible"] == 10
        first = screen["leaders"][0]
        proof = client.post(URL + "/evidence", json=common | dict(symbol=first["symbol"])).json()
        assert proof["value"] == first["value"] and proof["fingerprint"] == fp
        req = dict(fingerprint=fp, signal="2023-07-07", symbols=CODES[:12])
        holdings = client.post(URL + "/exposures", json=req).json()["rows"]
        assert set(holdings) == set(CODES[:12]) and len(holdings[CODES[0]]["values"]) == 50
        assert holdings[first["symbol"]]["values"]["pe_ttm"] == first["value"]
        for symbols in (CODES[:1] * 2, CODES[12:], [], CODES * 40):
            assert (
                client.post(URL + "/exposures", json=req | dict(symbols=symbols)).status_code == 422
            )
        data = client.post(
            URL + "/signal", json={k: v for k, v in q.items() if k != "field"}
        ).json()
        assert data["rows"][0]["symbol"] == first["symbol"]
        for edits in (
            {"field": "imaginary"},
            {"signal": "2023-07-09"},
            {"fingerprint": price},
            {"trade": True},
            {"study": study | {"selector": study["selector"] | {"require_calendar": "yes"}}},
        ):
            assert client.post(URL + "/profile", json=q | edits).status_code == 422
        assert (
            client.post(
                URL + "/evidence", json=common | dict(symbol=CODES[0], signal="2099-01-01")
            ).status_code
            == 422
        )
        after = client.get("/api/state").json()
        for name in ("portfolio", "strategies", "notes", "assets", "tasks"):
            assert before[name] == after[name]


def test_early_quarters_can_be_empty_but_mature_sources_cannot(monkeypatch):
    block = dict(success=False, code=9201, message="返回数据为空", result=None)
    monkeypatch.setattr(filings.time, "sleep", lambda _: None)
    monkeypatch.setattr(filings.exchange, "read_source", lambda *args: json.dumps(block))
    assert list(filings.rows(None, "income", "2026-12-31", lambda: None)) == []
    block["code"] = 500
    with pytest.raises(Problem):
        list(filings.rows(None, "income", "2026-12-31", lambda: None))
    empty_tables = {k: [] for k in ("calendar", "income", "balance", "summary", "cash")}
    store.check_coverage("2026-12-31", "2027-01-29", empty_tables)
    store.check_coverage("2026-06-30", "2026-07-31", empty_tables)
    with pytest.raises(Problem):
        store.check_coverage("2026-12-31", "2027-05-31", empty_tables)
    with pytest.raises(Problem):
        store.check_coverage("2026-12-31", "2027-02-28", empty_tables | {"summary": [{}]})


def test_agent_reports_real_pinned_coverage_and_ordered_filters_without_network(db, monkeypatch):
    from quantagent.jobs import Request, enqueue, read_run
    from quantagent.model import LocalModel
    from quantagent.worker import Worker

    seed(db.folder)
    key = install(db.folder)
    combined = pinned(db.folder).fingerprint
    s = mandate(pick("roe_ttm", bounds=[dict(field="debt", maximum=58)]), start="2022-01-04")
    monkeypatch.setattr(
        "httpx.Client.send", lambda *a, **kw: pytest.fail("offline study used network")
    )
    experiment = dict(study=s.model_dump(mode="json"), fingerprints={"PANEL": combined})
    with db.txn(write=True) as c:
        job = enqueue(c, Request(mode="backtest", question="检查因子质量", experiment=experiment))
    assert Worker(db, model=LocalModel(enabled=False)).once()
    with db.txn() as c:
        run = read_run(c, job)
    assert run["state"] == "done", run["error"]
    report = run["report"]
    body = " ".join(f["text"] for f in report["facts"])
    assert "有效覆盖率" in body and "资产负债率" in body
    assert any(key[:10] in f["source"] for f in report["facts"])
    assert "估值和财报快照不参与选股" not in body


def test_offline_replay_verifier_runs_on_a_rebuilt_archive(tmp_path):
    from quantagent.equity.verification import check_financial_replay

    seed(tmp_path)
    with pytest.raises(Problem):
        check_financial_replay(pinned(tmp_path))
    install(tmp_path)
    report = check_financial_replay(pinned(tmp_path))
    assert len(report["cutoffs"]) == 5 and report["values_checked"] == 1250
    assert report["fields"] == 50 and report["signals"] > 10
