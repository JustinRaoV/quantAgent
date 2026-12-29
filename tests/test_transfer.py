"""Local browser migration is deliberate, read-only at first, and cannot overwrite a book."""

from __future__ import annotations

import sqlite3
from contextlib import closing

import pytest
from fastapi.testclient import TestClient

from quantagent import backup, jobs
from quantagent.api import create_app
from quantagent.db import Database, Problem, save_setting
from tests.populated import seed
from tests.test_api import HEADERS, HOST, TOKEN

PATH = "/api/backup/"
BINARY = {"content-type": "application/octet-stream"}


@pytest.fixture
def file(tmp_path):
    old = Database(tmp_path / "原账本")
    seed(old)
    with old.txn(write=True) as c:
        request = jobs.Request(mode="brief", online=True)
        jobs.schedule_task(
            c, jobs.Task(title="旧任务", request=request, schedule=jobs.Schedule(frequency="daily"))
        )
        jobs.enqueue(c, request)
    copy = tmp_path / "personal.sqlite3"
    old.backup(copy)
    return copy


@pytest.fixture
def fresh(db):
    with TestClient(
        create_app(db, TOKEN, start_worker=False), base_url=HOST, headers=HEADERS
    ) as client:
        yield client


def inspect(client, file):
    return client.post(PATH + "inspect", content=file.read_bytes(), headers=BINARY)


def apply(client, file, version):
    return client.post(
        PATH + "restore", content=file.read_bytes(), headers=BINARY | {"x-confirm-backup": version}
    )


def test_review_first_preserves_cash_and_cancels_external_actions(fresh, db, file):
    assert fresh.get(PATH + "status").json()["empty"]
    initial = fresh.get("/api/state").json()
    review = inspect(fresh, file)
    assert review.is_success, review.text
    report = review.json()
    assert report["accounts"] == 2 and report["entries"] == 7
    assert report["plans"] == report["tasks"] == 1
    assert report["unfinished"] >= 1 and not report["restored"]
    assert "106718" not in review.text
    assert fresh.get("/api/state").json() == initial
    assert apply(fresh, file, "").status_code == 422
    assert apply(fresh, file, "wrong").status_code == 422
    assert fresh.get(PATH + "status").json()["empty"]
    assert apply(fresh, file, report["revision"]).json() == report | {"restored": True}
    after = fresh.get("/api/state").json()
    assert after["portfolio"]["value"] == "106718.30"
    assert not after["strategy"]["enabled"]
    assert after["tasks"] and all(not x["enabled"] for x in after["tasks"])
    assert all(r["state"] == "cancelled" for r in after["runs"])
    assert not fresh.get(PATH + "status").json()["empty"]
    assert apply(fresh, file, report["revision"]).status_code == 422
    assert inspect(fresh, file).status_code == 422
    assert fresh.get("/api/state").json() == after
    with db.txn() as c:
        assert c.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert (
            c.execute("SELECT count(*) FROM log WHERE action='backup.restore'").fetchone()[0] == 1
        )


def test_block_stale_approval_and_rollback_on_last_check(db, fresh, file):
    revision = inspect(fresh, file).json()["revision"]
    with closing(sqlite3.connect(file)) as c, c:
        c.execute("UPDATE accounts SET name='另一账户' WHERE id=1")
    assert apply(fresh, file, revision).status_code == 422
    checks = []

    def fail_after_write(c):
        checks.append(True)
        if len(checks) > 1:
            raise Problem("最后一步")

    with pytest.raises(Problem, match="最后一步"):
        backup.transfer(db, file, commit=True, check=fail_after_write)
    assert fresh.get(PATH + "status").json()["empty"]
    revision = inspect(fresh, file).json()["revision"]
    assert fresh.post("/api/accounts", json={"name": "此机", "balance": "10.01"}).is_success
    assert apply(fresh, file, revision).status_code == 422
    assert fresh.get("/api/state").json()["portfolio"]["value"] == "10.01"


def test_accept_only_consistent_known_schema_without_extra_objects(fresh, file):
    assert fresh.post(PATH + "inspect", json={}).status_code == 415
    for content in (b"", b"wrong", file.read_bytes()[:512]):
        assert fresh.post(PATH + "inspect", content=content, headers=BINARY).status_code == 422
    with closing(sqlite3.connect(file)) as c, c:
        save_setting(c, "practice", True)
    assert "预览" in inspect(fresh, file).json()["error"]
    with closing(sqlite3.connect(file)) as c, c:
        save_setting(c, "practice", False)
        c.execute("CREATE TABLE unrelated (id INTEGER)")
    assert "结构" in inspect(fresh, file).json()["error"]
    assert fresh.get(PATH + "status").json()["empty"]


def test_transfer_not_in_preview_or_unauthenticated(db, file):
    with TestClient(create_app(db, TOKEN, start_worker=False, preview="empty"), base_url=HOST) as c:
        assert inspect(c, file).status_code == 401
        c.headers.update(HEADERS)
        assert inspect(c, file).status_code == 403
        assert apply(c, file, "any").status_code == 403


def test_backup_tracks_only_actions_present_in_the_snapshot(fresh):
    assert fresh.get(PATH + "status").json()["changes"] is None
    assert fresh.get("/api/backup").content.startswith(b"SQLite format 3")
    data = fresh.get(PATH + "status").json()
    assert data["empty"] and data["changes"] == 0
    assert fresh.post("/api/accounts", json={"name": "新账户"}).is_success
    assert fresh.get(PATH + "status").json()["changes"] > 0
    assert fresh.get("/api/backup").is_success
    assert fresh.get(PATH + "status").json()["changes"] == 0
