"""Web controls for the same sealed research as the local CLI."""

import threading
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from quantagent.allocation.cycles import sources, study
from quantagent.api import create_app
from quantagent.db import Problem
from quantagent.platform_io import lock_exclusive
from quantagent.screen_sync import Stopped
from tests.test_api import HEADERS, HOST, TOKEN

CYCLES = "/api/lab/allocation/cycles"
JOBS = CYCLES + "/job"


def test_launch_requires_authorization_a_specific_mode_and_local_prerequisites(db):
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST) as client:
        assert client.get(JOBS).status_code == 401
        assert client.post(JOBS, json={"mode": "download"}).status_code == 401
        assert client.request("DELETE", JOBS, json={}).status_code == 401
        client.headers.update(HEADERS)
        status = client.get(JOBS).json()
        assert not any(status["inputs"].values())
        assert not status["job"]["running"] and not status["sync"]["running"]
        assert not study.directory(db.folder).exists()
        for payload in ({}, {"mode": "download", "url": "x"}, {"mode": "invalid"}):
            assert client.post(JOBS, json=payload).status_code == 422
        missing = client.post(JOBS, json={"mode": "download"})
        assert missing.status_code == 422 and "历史库" in missing.json()["error"]
        assert not study.directory(db.folder).exists()
    preview = create_app(db, TOKEN, start_worker=False, preview="sample")
    with TestClient(preview, base_url=HOST, headers=HEADERS) as client:
        assert "预览" in client.post(JOBS, json={"mode": "download"}).json()["error"]


def test_one_shared_worker_and_only_the_owner_may_cancel(db, monkeypatch):
    root = study.directory(db.folder)
    (root / "etf").mkdir(parents=True)
    entered = threading.Event()
    proceed = threading.Event()

    def download(folder, *, verify, download, progress):
        assert folder == db.folder and download and not verify
        progress("核对公开行情")
        entered.set()
        proceed.wait(10)
        progress("校验")
        pytest.fail("Cancelled computation should not publish")

    monkeypatch.setattr(study, "run", download)
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST, headers=HEADERS) as client:
        assert client.post(JOBS, json={"mode": "replay"}).status_code == 422
        assert client.post(JOBS, json={"mode": "download"}).status_code == 202
        try:
            assert entered.wait(5)
            status = client.get(JOBS).json()["job"]
            assert status["phase"] == "核对公开行情" and status["slot"] == "cycles"
            assert "progress" not in status
            assert client.post(JOBS, json={"mode": "download"}).status_code == 422
            assert client.post("/api/lab/equity/sync", json={}).status_code == 422
            for path in ("/api/lab/equity/optimization", "/api/lab/allocation"):
                assert client.request("DELETE", path, json={}).status_code == 422
            assert client.request("DELETE", JOBS, json={}).json()["stopping"]
        finally:
            proceed.set()
        app.state.services.experiments.thread.join(5)
        job = client.get(JOBS).json()["job"]
        assert job["cancelled"] and not job["running"] and study.read(db.folder) is None


def test_prior_inputs_are_replayed_or_verified_without_a_download(db, monkeypatch):
    root = study.directory(db.folder)
    (root / "etf").mkdir(parents=True)
    (root / "data").mkdir()
    (root / "data" / "sources.json").write_bytes(b"{}")
    (root / "research.json").write_bytes(b"prior")
    calls = []

    def local(folder, *, verify, download, progress):
        assert folder == db.folder
        calls.append((download, verify))
        return {"id": "a" * 64}

    monkeypatch.setattr(study, "run", local)
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST, headers=HEADERS) as client:
        status = client.get(JOBS).json()
        assert status["inputs"]["sealed"] and status["inputs"]["funds"]
        assert client.post(JOBS, json={"mode": "download"}).status_code == 422
        for mode in ("replay", "verify"):
            assert client.post(JOBS, json={"mode": mode}).status_code == 202
            app.state.services.experiments.thread.join(5)
            job = client.get(JOBS).json()["job"]
            assert job["mode"] == mode and job["report_id"] == "a" * 64
        assert calls == [(False, False), (False, True)]
        assert (root / "research.json").read_bytes() == b"prior"


def test_cli_and_web_cannot_write_the_same_study_together(db):
    root = study.directory(db.folder)
    root.mkdir(mode=0o700)
    with (root / ".lock").open("ab") as handle:
        lock_exclusive(handle)
        with pytest.raises(Problem, match="已有长周期研究"):
            study.run(db.folder)


def test_interrupted_download_resumes_only_missing_files(tmp_path, monkeypatch):
    target = tmp_path / "data"
    one = sources.Source("https://example.org/first")
    two = sources.Source("https://example.org/second")
    seen = []

    def record(client, src):
        seen.append(src)
        return b"<table>2025</table>"

    def stop_after_first(phase):
        if "2/2" in phase:
            raise Stopped()

    monkeypatch.setattr(sources, "catalogue", lambda: {"curve1": one, "curve2": two})
    monkeypatch.setattr(sources, "time", SimpleNamespace(sleep=lambda _: None))
    monkeypatch.setattr(sources, "fetch", record)
    with pytest.raises(Stopped):
        sources.acquire(target, stop_after_first)
    assert seen == [one] and (target / "curve1").exists()
    assert not (target / "sources.json").exists()
    sources.acquire(target, lambda _: None)
    assert seen == [one, two] and (target / "sources.json").exists()
    with pytest.raises(Problem, match="已封存"):
        sources.acquire(target)
    assert seen == [one, two]
