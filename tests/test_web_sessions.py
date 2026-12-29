"""Fresh browser sessions, optional local login and container port ownership."""

import io
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from quantagent import __main__ as cli
from quantagent import session
from quantagent.api import create_app
from quantagent.db import Problem
from quantagent.server import login_link
from quantagent.session import SignIn, set_password
from tests.test_api import HEADERS, HOST, TOKEN


@pytest.mark.parametrize("is_terminal", [True, False])
def test_cli_can_print_chinese_to_a_legacy_stream(monkeypatch, is_terminal):
    class LegacyStream(io.TextIOWrapper):
        def isatty(self):
            return is_terminal

    target = io.BytesIO()
    with LegacyStream(target, encoding="cp1252") as stream:
        with monkeypatch.context() as patch:
            patch.setattr(sys, "stdout", stream)
            patch.setattr(sys, "stderr", stream)
            patch.setattr(cli, "main", lambda: print("个人工作台", flush=True))
            cli.entrypoint()
        assert target.getvalue().decode("utf-8").strip() == "个人工作台"


def test_ticket_is_one_use_only_and_does_not_grant_general_api_access(db):
    with TestClient(create_app(db, TOKEN, start_worker=False), base_url=HOST) as client:
        assert client.post("/api/session/link", json={}).status_code == 401
        issue = client.post("/api/session/link", headers=HEADERS, json={})
        code = issue.json()["ticket"]
        assert code != TOKEN and issue.headers["cache-control"] == "no-store"
        assert (
            client.get("/api/state", headers={"authorization": "Bearer " + code}).status_code == 401
        )
        body = {"kind": "ticket", "value": code}
        url = "/api/session/login"
        assert (
            client.post(url, json=body, headers={"origin": "https://other.invalid"}).status_code
            == 403
        )
        assert client.post(url, json=body, headers={"host": "notlocalhost:8765"}).status_code == 403
        assert (
            client.post(url, json=body, headers={"sec-fetch-site": "cross-site"}).status_code == 403
        )
        assert client.post(url, json=body | {"token": TOKEN}).status_code == 422
        assert client.post(url, json=body | {"value": "x" * 4000}).status_code == 413
        assert client.post(url, json=body | {"value": "wrong"}).status_code == 401
        result = client.post(url, json=body)
        assert result.json() == {"access": TOKEN}
        assert result.headers["cache-control"] == "no-store"
        assert client.post(url, json=body).status_code == 401


def test_new_link_supersedes_stale_link_and_expires(tmp_path, monkeypatch):
    manager = SignIn(tmp_path)
    clock = [0.0]
    monkeypatch.setattr(session, "monotonic", lambda: clock[0])
    old = manager.issue()
    code = manager.issue()
    assert not manager.accept(old, ticket=True)
    clock[0] += session.LIFETIME
    assert not manager.accept(code, ticket=True)
    concurrent = manager.issue()
    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(lambda _: manager.accept(concurrent, ticket=True), range(16))) == 1


def test_owner_opt_in_outside_ledger_survives_restart_and_can_be_reset(db, monkeypatch):
    clock = [0.0]
    monkeypatch.setattr(session, "monotonic", lambda: clock[0])
    password = "correct test phrase 3735"
    with pytest.raises(Problem):
        set_password(db.folder, "short")
    manager = SignIn(db.folder)
    assert not manager.accept(password, ticket=False)
    set_password(db.folder, password)
    file = db.folder / session.CREDENTIAL_FILE
    assert password not in file.read_text()
    if os.name != "nt":
        assert file.stat().st_mode & 0o077 == 0
    assert manager.accept(password, ticket=False)
    manager = SignIn(db.folder)
    for _ in range(session.LIMIT):
        assert not manager.accept("mistyped", ticket=False)
    with pytest.raises(Problem):
        manager.accept(password, ticket=False)
    ticket = manager.issue()
    assert manager.accept(ticket, ticket=True)
    clock[0] += 61
    assert manager.accept(password, ticket=False)
    updated = "new test passphrase 85"
    set_password(db.folder, updated)
    assert not manager.accept(password, ticket=False)
    with TestClient(create_app(db, TOKEN, start_worker=False), base_url=HOST) as client:
        assert client.post(
            "/api/session/login", json={"kind": "password", "value": updated}
        ).json() == {"access": TOKEN}
        assert updated not in client.get("/api/state", headers=HEADERS).text


def test_preview_never_offers_a_persistent_login(db):
    with TestClient(
        create_app(db, TOKEN, start_worker=False, preview="sample"), base_url=HOST
    ) as client:
        assert client.post("/api/session/link", headers=HEADERS, json={}).status_code == 403
        assert (
            client.post("/api/session/login", json={"kind": "password", "value": "no"}).status_code
            == 401
        )


def test_no_running_service(tmp_path: Path):
    with pytest.raises(Problem, match="启动"):
        login_link(tmp_path)


def test_authenticated_owner_can_enrol_and_change_but_never_retrieve_a_password(db):
    url = "/api/session/password"
    a = "example only 382107"
    b = "replacement example 844"
    with TestClient(create_app(db, TOKEN, start_worker=False), base_url=HOST) as client:
        assert client.post(url, json={"value": a}).status_code == 401
        assert (
            client.post(
                url, headers=HEADERS | {"origin": "https://other.invalid"}, json={"value": a}
            ).status_code
            == 403
        )
        assert client.post(url, headers=HEADERS, json={"value": "tiny"}).status_code == 422
        assert client.get(url, headers=HEADERS).status_code == 405
        assert client.get("/api/state", headers=HEADERS).json()["status"]["password_set"] is False
        pending = client.post("/api/session/link", headers=HEADERS, json={}).json()["ticket"]
        saved = client.post(url, headers=HEADERS, json={"value": a})
        assert saved.json() == {"configured": True}
        assert (
            client.post("/api/session/login", json={"kind": "ticket", "value": pending}).status_code
            == 401
        )
        assert client.post(url, headers=HEADERS, json={"value": b}).status_code == 422
        assert (
            client.post(url, headers=HEADERS, json={"value": b, "current": "incorrect"}).status_code
            == 422
        )
        assert client.post(url, headers=HEADERS, json={"value": b, "current": a}).status_code == 200
        state = client.get("/api/state", headers=HEADERS)
        assert state.json()["status"]["password_set"] is True
        assert b not in state.text and a not in state.text
        assert (
            client.post("/api/session/login", json={"kind": "password", "value": a}).status_code
            == 401
        )
        assert (
            client.post("/api/session/login", json={"kind": "password", "value": b}).status_code
            == 200
        )
        assert b.encode() not in client.get("/api/backup", headers=HEADERS).content
    with TestClient(
        create_app(db, TOKEN, start_worker=False, preview="sample"), base_url=HOST
    ) as client:
        assert client.post(url, headers=HEADERS, json={"value": a}).status_code == 403
        assert (
            client.post("/api/session/login", json={"kind": "password", "value": b}).status_code
            == 401
        )
