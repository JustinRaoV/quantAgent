from __future__ import annotations

import hashlib
import os

import pytest
from fastapi.testclient import TestClient

from quantagent import storage
from quantagent.api import create_app
from quantagent.db import Problem
from quantagent.equity import financial_store as store
from quantagent.equity.service import current, pinned
from tests.equity_seed import seed
from tests.financial_seed import install, observations
from tests.test_api import HEADERS, HOST, TOKEN

URL = "/api/storage"


def progress(folder):
    root = folder / store.ROOT
    batch = root / "batch-v2-2026-03-31-full"
    batch.mkdir(parents=True)
    archive = root / "indicators.part"
    archive.write_bytes(b"PK\x03\x04" + bytes(501))
    report = batch / "2024-12-31.part"
    data = bytes(store.REPORT.itemsize)
    report.write_bytes(hashlib.sha256(data).digest() + data)
    return archive, report


def test_storage_accounting_discards_only_verified_progress(db):
    seed(db.folder)
    key = install(db.folder)
    root = db.folder / store.ROOT
    archive, report = progress(db.folder)
    amount = archive.stat().st_size + report.stat().st_size
    held = {
        db.folder / "indicators.part": b"outside",
        root / "unrecognized.part": b"keep",
        root / key / "2023-06-30.part": report.read_bytes(),
        report.parent / "2023-06-30.part": b"not a valid quarter",
        report.parent / "my records": b"personal",
    }
    for f, data in held.items():
        f.write_bytes(data)
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST) as client:
        assert client.get(URL).status_code == 401
        client.headers.update(HEADERS)
        initial = client.get("/api/state").json()
        before = client.get(URL).json()
        assert before["groups"]["ledger"] >= db.path.stat().st_size
        assert before["pending"] == amount
        assert before["total"] == sum(before["groups"].values())
        assert str(db.folder) not in str(before)
        target = URL + "/discard"
        confirm = {"revision": before["revision"], "confirm": True}
        for invalid in [
            confirm | {"confirm": False},
            confirm | {"file": "any"},
            confirm | {"revision": "0" * 64},
        ]:
            assert client.post(target, json=invalid).status_code == 422
        with store.exclusive(root):
            assert client.post(target, json=confirm).status_code == 422
        assert archive.exists() and report.exists()
        archive.write_bytes(archive.read_bytes() + b"more")
        assert client.post(target, json=confirm).status_code == 422
        confirm["revision"] = client.get(URL).json()["revision"]
        assert client.post(target, json=confirm).json() == {"removed": amount + 4}
        assert not archive.exists() and not report.exists()
        after = client.get(URL).json()
        assert after["pending"] == 0 and after["revision"] is None
        assert after["groups"]["filings"] == before["groups"]["filings"] - amount
        assert client.post(target, json=confirm).status_code == 422
        assert all(f.read_bytes() == d for f, d in held.items())
        assert current(root) == key
        assert pinned(db.folder).financial is not None
        assert client.get("/api/state").json()["portfolio"] == initial["portfolio"]


def test_discard_rejects_links_and_sync_conflicts(tmp_path):
    archive, report = progress(tmp_path)
    copy = tmp_path / "copy"
    os.link(archive, copy)
    outside = tmp_path / "other"
    report.rename(outside)
    if os.name != "nt":
        report.symlink_to(outside)
    assert storage.usage(tmp_path)["pending"] == 0
    assert storage.usage(tmp_path, syncing=True)["revision"] is None
    with pytest.raises(Problem):
        storage.discard(tmp_path, storage.Discard(confirm=True, revision="1" * 64))
    assert outside.exists() and copy.exists() and archive.exists()


def test_refresh_date_alone_never_duplicates_a_verified_edition(tmp_path, monkeypatch):
    seed(tmp_path)
    key = install(tmp_path)
    root = tmp_path / store.ROOT
    tape = pinned(tmp_path)

    def repeat(root, work, through, step, prior, **options):
        assert prior is not None
        records, cap = observations()
        archive, report = progress(tmp_path)
        tag = store.write(work, records, cap, "2024-06-21", "2024-07-02")
        assert tag != key
        return tag, report.parent

    monkeypatch.setattr(store, "build", repeat)
    result = store.refresh(tmp_path, tape, lambda *a: None)
    assert current(root) == key and result["collected"] == "2024-07-01"
    assert {p.name for p in root.iterdir() if p.is_dir()} == {key}
    assert pinned(tmp_path).fingerprint == tape.fingerprint
    assert storage.usage(tmp_path)["pending"] == 0
