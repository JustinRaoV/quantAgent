"""The custom holdout is withheld on the wire, and research never touches the ledger."""

import json
import threading
from hashlib import sha256

import pytest
from fastapi.testclient import TestClient

from quantagent import trial_store, trials
from quantagent.api import create_app
from quantagent.db import Problem, dump
from quantagent.equity.census import Design
from quantagent.equity.experiments import key_for
from quantagent.equity.service import Library
from quantagent.equity.simulation import simulate
from quantagent.equity.spec import Mandate
from quantagent.trials import Request, Trials
from tests.optimization_seed import install
from tests.test_api import HEADERS, HOST, TOKEN

PATH = "/api/lab/equity/optimization"
CONFIG = Design(end="2025-01-31", holdout="2023-01-01", validation="2020-01-01")


def test_complete_market_authorization_blind_test_reveal_and_portfolio_replay(db):
    install(db.folder)
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST) as client:
        assert client.get(PATH).status_code == 401
        assert client.get(PATH + "/result?slot=main").status_code == 401
        client.headers.update(HEADERS)
        assert client.get(PATH + "/result?slot=../../invest").status_code == 422
        assert not client.get(PATH).json()["cache"]
        assert client.get(PATH + "/result?slot=custom").json() is None
        assert client.post(PATH, json={"design": {}, "fingerprint": "0" * 64}).status_code == 422
        before = client.get("/api/state").json()
        tape = app.state.services.library.market()
        data = dict(design=json.loads(dump(CONFIG.model_dump())), fingerprint=tape.fingerprint)
        preview = PATH + "/design"
        assert client.post(preview, json={}).status_code == 422
        assert client.post(preview, json={**data["design"], "id": "0" * 64}).status_code == 422
        assert client.post(preview, json={**data["design"], "capital": -1}).status_code == 422
        restored = client.post(preview, json=data["design"]).json()
        assert restored == {"id": key_for(tape, CONFIG), "design": data["design"]}
        assert client.get(PATH).json()["cache"] == {}
        assert (
            client.post(PATH, json=data, headers={"Origin": "https://outside.test"}).status_code
            == 403
        )
        first = client.post(PATH, json=data)
        assert first.status_code == 202
        assert first.json()["slot"] == "custom"
        assert client.post(PATH, json=data).status_code == 422
        assert client.post("/api/lab/equity/financials", json={}).status_code == 422
        app.state.services.experiments.thread.join(timeout=30)
        now = client.get(PATH).json()
        assert not now["job"]["running"] and now["job"]["progress"] == 100, now
        p = client.get(PATH + "/result?slot=custom").json()
        assert not p["revealed"] and set(p["phases"]) == {"train", "validation"}
        assert set(p["pairs"]) == {"validation"} and "checks" not in p
        assert client.post(PATH, json={**data, "compare_controls": True}).status_code == 422
        assert client.get(PATH + "/result?slot=checks").status_code == 422
        assert list(p["portfolios"]) == ["validation"]
        assert not p.get("continuous") and "seen_ids" not in p
        assert max(f["year"] for f in p["folds"]) == 2022
        assert all(v["entry"] < p["design"]["holdout"] for v in p["periods"])
        assert all("confirmed" not in v for v in p["phases"]["validation"]["adjusted"].values())
        assert set(p["fit"]["fields"]) and p["fit"]["through"] == "2019-11-29"
        assert client.post(PATH + "/reveal", json={"id": "0" * 64}).status_code == 422
        full = client.post(PATH + "/reveal", json={"id": p["id"]}).json()
        assert full["revealed"] and full["views"] == full["attempts"] == 1
        assert full["fit"] == p["fit"]
        assert full["phases"]["holdout"]["months"] == 25
        assert len(full["continuous"]) == 5
        assert all(v["result"]["months"] == 61 for v in full["continuous"])
        assert len(full["fields"]) == 60
        assert full["phases"]["holdout"]["adjusted"]["market_cap"]["ic"] is None
        for stage, rows in full["portfolios"].items():
            assert len(rows) == 7
            for row in rows:
                original = row["result"]
                assert original["months"] == full["phases"][stage]["months"]
                assert original["curve"][-1][1] == original["ending"]
                assert original["trade_cost"] == pytest.approx(sum(original["costs"].values()))
                assert original["ending"] - CONFIG.capital == pytest.approx(original["pnl"])
                assert sum(float(v["pnl"]) for v in original["positions"]) == pytest.approx(
                    original["pnl"]
                )
            test = next(row for row in rows if row["key"] == "selected_shrunk")
            post = client.post(
                "/api/lab/equity/replay",
                json={"fingerprint": tape.fingerprint, "study": test["study"]},
            ).json()
            assert post["run_id"] == test["result"]["run_id"]
            assert float(post["stats"]["ending"]) == test["result"]["ending"]
            for k, drop in test["omissions"].items():
                v = Mandate(**drop["study"])
                assert (
                    k not in v.selector.fields and sum(f.weight for f in v.selector.factors) == 100
                )
                assert drop["added"] == pytest.approx(
                    test["result"]["return_pct"] - drop["without"], abs=0.00001
                )
                assert drop["run_id"] == simulate(v, tape)["run_id"]
        assert client.post(PATH + "/reveal", json={"id": p["id"]}).json()["views"] == 1
        after = client.get("/api/state").json()
        for key in (
            "portfolio",
            "strategy",
            "strategies",
            "months",
            "plan",
            "runs",
            "tasks",
            "assets",
            "notes",
        ):
            assert before[key] == after[key]
        assert after["status"]["revision"] == before["status"]["revision"]


def test_stop_lock_and_seen_experiment_id_survive_custom_slot_replacement(db, monkeypatch):
    install(db.folder)
    library = Library(db.folder)
    service = Trials(library)
    tape = library.market()
    called = []

    def quick(t, d, p, progress):
        return dict(
            id=key_for(t, d),
            design=d.model_dump(),
            fingerprint=t.fingerprint,
            portfolios={"validation": [], "holdout": [42]},
            phases={"holdout": 123},
            periods=[],
            folds=[],
            continuous=[123],
        )

    monkeypatch.setattr(trials, "analyze", quick)
    monkeypatch.setattr(trials, "scan", lambda t, d, p: called.append(d) or 1)
    req = Request(design=CONFIG, fingerprint=tape.fingerprint)

    def run(r):
        return service.compute(r, lambda *_: None)

    one = run(req)
    assert not service.read("custom")["revealed"]
    reveal = trials.Reveal(id=one["id"])
    assert service.reveal(reveal)["views"] == 1
    other = run(
        Request(design=CONFIG.model_copy(update={"capital": 120000}), fingerprint=tape.fingerprint)
    )
    assert not service.read("custom")["revealed"] and other["attempts"] == 2
    assert run(req)["revealed"] and len(called) == 1
    assert service.read("custom")["views"] == 1
    second = Request(
        design=CONFIG.model_copy(update={"control": "size"}), fingerprint=tape.fingerprint
    )
    run(second)
    assert len(called) == 2 and service.metadata()["cache"]["custom"]["attempts"] == 4
    path = service.reports.path("custom")
    first = sha256(path.read_bytes()).digest()

    def block(t, d, progress):
        event.set()
        assert end.wait(4)
        progress("试验", 50)

    event = threading.Event()
    end = threading.Event()
    monkeypatch.setattr(trials, "scan", block)
    service.start(req)
    try:
        assert event.wait(2)
        with pytest.raises(Problem, match="运行"):
            service.reveal(reveal)
        service.stop()
    finally:
        end.set()
        service.thread.join(5)
    assert service.status()["cancelled"]
    assert sha256(path.read_bytes()).digest() == first
    service.close()


def test_reject_corrupt_stale_or_external_cache(db):
    install(db.folder)
    library = Library(db.folder)
    service = Trials(library)
    tape = library.market()
    p = service.reports.path("custom")
    service.reports.write(
        "custom", dict(design=CONFIG.model_dump(), fingerprint=tape.fingerprint, id="e" * 64)
    )
    with pytest.raises(Problem, match="重新计算"):
        service.read("custom")
    with pytest.raises(Problem, match="重新计算"):
        service.reveal(trials.Reveal(id="e" * 64))
    p.write_bytes(p.read_bytes()[:-1])
    assert service.metadata()["cache"] == dict(custom=dict(invalid=True))
    with pytest.raises(Problem, match="校验"):
        service.read("custom")
    p.unlink()
    p.symlink_to(db.folder / "invest.sqlite3")
    with pytest.raises(Problem, match="路径"):
        service.read("custom")
    assert service.metadata()["cache"]["custom"]["invalid"]
    with pytest.raises(Problem):
        service.reports.path("../")


def test_optional_controls_follow_the_preset_id_only_and_hide_corrupted_cache(db, monkeypatch):
    install(db.folder)
    service = Trials(Library(db.folder))
    tape = service.library.market()
    from quantagent.equity.experiments import MAIN
    from quantagent.equity.study_checks import signatures

    rules = Request(design=MAIN, fingerprint=tape.fingerprint, compare_controls=True)
    with pytest.raises(Problem, match="先完成"):
        service.start(rules)

    # A miniature valid cache lets us test publication and invalidation without any
    # dependencies on calendar membership of the installed, shorter price fixture.
    def frame(d):
        return dict(
            id=key_for(tape, d),
            design=d.model_dump(),
            fingerprint=tape.fingerprint,
            portfolios={},
            revealed=True,
            as_of="now",
            attempts=1,
        )

    def check(t, progress):
        return dict(ids=signatures(t), joint={}, rows={})

    service.reports.write("main", frame(MAIN))
    service.reports.write("custom", frame(CONFIG))
    assert not service.metadata()["checks"]
    assert not service.present("main").get("checks")
    monkeypatch.setattr(trials, "crosscheck", check)
    before = service.reports.path("custom").read_bytes()
    assert service.start(rules)["compare_controls"]
    service.thread.join(timeout=3)
    assert service.status()["progress"] == 100
    assert service.metadata()["checks"]
    assert len(service.present("main")["checks"]["ids"]) == 10
    assert "checks" not in service.present("custom")
    assert service.reports.path("custom").read_bytes() == before
    with pytest.raises(Problem, match="未知"):
        service.read("checks")
    service.reports.write("checks", {"ids": {}})
    assert "checks" not in service.present("main")
    service.reports.path("checks").write_bytes(b"corrupt")
    assert "checks" not in service.present("main")


def test_research_cache_never_publishes_a_partial_or_unreadable_report(tmp_path, monkeypatch):
    store = trial_store.TrialStore(tmp_path)
    store.write("allocation", {"old": True})
    with monkeypatch.context() as patch:
        patch.setattr(trial_store, "MAX_REPORT", 64)
        with pytest.raises(Problem, match="过大"):
            store.write("allocation", {"data": "x" * 80})

    def full_file_system(_src, _dest):
        raise OSError("test disk full")

    with monkeypatch.context() as patch:
        patch.setattr(trial_store.os, "replace", full_file_system)
        with pytest.raises(OSError):
            store.write("allocation", {"new": True})
    assert list(store.root.iterdir()) == [store.path("allocation")]
    assert store.read("allocation") == {"old": True}

    for payload in (b"[]", b"{"):
        store.path("allocation").write_bytes(sha256(payload).digest() + payload)
        with pytest.raises(Problem, match="格式无效"):
            store.read("allocation")


def test_allocation_cannot_use_a_factor_study_from_a_different_market(db, monkeypatch):
    from quantagent.allocation import analysis, observation
    from quantagent.equity.experiments import MAIN

    install(db.folder)
    service = Trials(Library(db.folder))
    tape = service.library.market()
    request = trials.AllocationRequest(fingerprint=tape.fingerprint)
    saved = dict(
        id=key_for(tape, MAIN),
        design=MAIN.model_dump(),
        fingerprint=tape.fingerprint,
        revealed=True,
    )
    received = []

    def analyze(value, factors, progress):
        assert value.fingerprint == tape.fingerprint
        received.append(factors)
        return {"id": analysis.identity(value)}

    monkeypatch.setattr(analysis, "analyze", analyze)
    monkeypatch.setattr(observation, "attach", lambda *_: None)
    service.reports.write("main", dict(saved, fingerprint="a" * 64))
    service.compute(request, lambda *_: None)
    service.reports.write("main", saved)
    service.compute(request, lambda *_: None)
    assert received == [None, json.loads(dump(saved))]
    assert service.ready("allocation")
    before = service.allocation_report()
    service.reports.write("main", dict(saved, id="b" * 64))
    with pytest.raises(Problem, match="版本已变更"):
        service.compute(request, lambda *_: None)
    assert service.allocation_report() == before
