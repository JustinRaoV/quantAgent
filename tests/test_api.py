import time

import pytest
from fastapi.testclient import TestClient

from quantagent.__main__ import restore
from quantagent.api import create_app
from quantagent.db import Database, Problem, today
from quantagent.model import LocalModel
from quantagent.worker import Worker
from tests.populated import seed

HOST = "http://127.0.0.1:8765"
TOKEN = "private-test-launch-capability"
HEADERS = {"Authorization": "Bearer " + TOKEN}


@pytest.fixture
def client(db):
    worker = Worker(db, LocalModel(enabled=False))
    app = create_app(db, TOKEN, worker=worker)
    with TestClient(app, base_url=HOST, headers=HEADERS) as c:
        yield c


def test_nothing_private_before_auth(db):
    app = create_app(db, TOKEN, start_worker=False)
    with TestClient(app, base_url=HOST) as c:
        assert c.get("/healthz").status_code == 200
        for url in ("state", "log", "backup", "entries", "portfolio", "runs", "export"):
            assert c.get("/api/" + url).status_code == 401
        assert c.post("/api/accounts", json={"name": "x"}).status_code == 401
        assert c.get("/api/state", headers=HEADERS | {"host": "bad.example"}).status_code == 403
        assert (
            c.post(
                "/api/accounts",
                headers=HEADERS | {"origin": "https://bad.example"},
                json={"name": "x"},
            ).status_code
            == 403
        )
        assert c.post("/api/runs", headers=HEADERS, content="{}").status_code == 415
        assert (
            c.get("/api/state", headers=HEADERS | {"sec-fetch-site": "cross-site"}).status_code
            == 403
        )
        assert c.get("/docs").status_code == 404
        result = c.get("/api/state", headers=HEADERS)
        assert result.headers["Cache-Control"] == "no-store"
        assert "default-src 'self'" in result.headers["Content-Security-Policy"]
        assert TOKEN not in result.text
        assert not result.json()["portfolio"]["accounts"]


def test_open_record_reconcile_reverse_and_restore(client, tmp_path):
    assert client.post("/api/accounts", json={"name": "A", "balance": "1200.00"}).status_code == 201
    assert client.post("/api/accounts", json={"name": "A"}).status_code == 409
    details = {"name": "alpha", "category": "fund", "symbol": "000001.OF"}
    item = {
        "asset": details,
        "kind": "buy",
        "day": str(today()),
        "account": 1,
        "symbol": details["symbol"],
        "quantity": "1000.20",
        "price": "1.05",
        "ref": "x1",
        "fee": "1.00",
    }
    r = client.post("/api/entries", json=item)
    assert r.status_code == 201, r.text
    assert client.post("/api/entries", json=item).json()["added"] is False
    assert (
        client.post("/api/entries", json=item | {"quantity": "2000.2", "ref": "x2"}).status_code
        == 422
    )
    snapshot = client.get("/api/state").json()["portfolio"]
    assert snapshot["value"] == "1199.00" and snapshot["cash"] == "148.79"
    assert client.post(
        "/api/prices", json={"symbol": item["symbol"], "price": "1.06", "day": item["day"]}
    ).is_success
    assert client.get("/api/portfolio").json()["value"] == "1209.00"
    assert (
        client.post("/api/scenario", json={"shocks": {"fund": -10}}).json()["change"] == "-106.02"
    )
    assert client.put("/api/policy", json={"cap": 40, "reserve": "500"}).is_success
    assert len(client.get("/api/state").json()["alerts"]) == 2
    assert client.post("/api/entries/1/void", json={"reason": "重复"}).status_code == 422
    assert client.get("/api/entries").json()["total"] == 2
    backup = client.get("/api/backup")
    path = tmp_path / "backup.sqlite3"
    path.write_bytes(backup.content)
    restore(path, tmp_path / "restored")
    with pytest.raises(Problem):
        restore(path, tmp_path / "restored")
    with Database(tmp_path / "restored").txn() as c:
        assert c.execute("SELECT COUNT(*) FROM entries").fetchone()[0] == 2
    assert client.post("/api/entries/2/void", json={"reason": "撤销"}).is_success
    assert client.get("/api/portfolio").json()["value"] == "1200.00"
    assert client.get("/api/export").text.count("入金") == 1


def test_import_research_schedule_and_review(client):
    data = {"text": "流水号,日期,账户,币种,类型,金额\nD,2025-04-24,账户一,CNY,入金,8000\n"}
    preview = client.post("/api/import", json=data).json()
    assert client.get("/api/state").json()["portfolio"]["count"] == 0
    assert client.post("/api/import", json=data | {"confirm": preview["token"]}).json()["committed"]
    task = client.post(
        "/api/tasks",
        json={"title": "日常", "schedule": {"frequency": "daily"}, "request": {"mode": "brief"}},
    ).json()["id"]
    key = client.post(f"/api/tasks/{task}/run", json={}).json()["id"]
    for _ in range(120):
        result = client.get(f"/api/runs/{key}").json()
        if result["state"] not in ("queued", "running"):
            break
        time.sleep(0.02)
    assert result["state"] == "done" and result["report"]["engine"] == "rules"
    assert result["report"]["calls"] == 0
    assert "8,000" in result["report"]["facts"][0]["text"]
    note = client.post(
        "/api/notes",
        json={"kind": "decision", "run_id": key, "review": str(today()), "content": "测试决定"},
    ).json()["id"]
    assert client.get("/api/state").json()["notes"][0]["due"]
    assert client.post(f"/api/notes/{note}/review", json={"outcome": "完成"}).is_success
    assert client.post(f"/api/notes/{note}/archive", json={}).is_success
    assert not client.get("/api/state").json()["notes"]
    assert client.post(f"/api/tasks/{task}/pause", json={}).is_success
    assert client.post(f"/api/tasks/{task}/archive", json={}).is_success
    assert not client.get("/api/state").json()["tasks"]


def test_populated_fixture_refuses_to_overwrite_existing_data(db):
    child = Database(db.folder / "isolated")
    seed(child)
    with pytest.raises(Problem):
        seed(child)
    with db.txn() as c:
        assert c.execute("select count(*) from entries").fetchone()[0] == 0
    with child.txn() as c:
        assert c.execute("select count(*) from entries").fetchone()[0] > 5


def test_client_launch_is_allowlisted(monkeypatch):
    from types import SimpleNamespace

    from quantagent import connections

    called = []

    def invoke(args, **kwargs):
        called.append(args)
        return SimpleNamespace(stdout=b'["com.xdzq.Mac2022"]')

    monkeypatch.setattr(connections.sys, "platform", "darwin")
    monkeypatch.setattr(connections.subprocess, "run", invoke)
    found = connections.clients()
    assert [k for k, item in found.items() if item["installed"]] == ["mac"]
    assert found["mac"]["store"].endswith("/id1662421671")
    assert connections.launch("mac") == {"opened": True}
    assert called[-1] == ["/usr/bin/open", "-b", "com.xdzq.Mac2022"]
    with pytest.raises(Problem):
        connections.launch("https://example.org")
    assert len(called) == 2


def test_private_window_failure_keeps_token_out_of_logs(monkeypatch, capsys):
    from quantagent import server as cli

    url = HOST + "/#ticket=test-once"
    monkeypatch.setattr(cli.webbrowser, "open", lambda *_args, **_kwargs: False)
    cli.open_window(url)
    assert url not in capsys.readouterr().out
    cli.open_window(url, print_url=True)
    assert url in capsys.readouterr().out


def test_entry_totals_are_rounded_in_the_account_currency(client):
    assert client.post(
        "/api/accounts", json={"name": "日元", "currency": "JPY", "balance": "200"}
    ).is_success
    trade = {
        "account": 1,
        "day": str(today()),
        "kind": "buy",
        "symbol": "TEST",
        "ref": "event-1",
        "price": "10.125",
        "quantity": "4",
        "asset": {"category": "fund", "symbol": "TEST", "name": "样本", "currency": "JPY"},
    }
    assert client.post("/api/entries", json=trade).is_success
    result = client.get("/api/entries?account=1&symbol=TEST").json()
    assert result["items"][0]["currency"] == "JPY"
    assert result["items"][0]["gross"] == "41"
    assert result["total"] == 1


def test_strategy_api_guards_writes_and_survives_restore(client, tmp_path):
    from quantagent.strategy import strategies

    empty = client.get("/api/state").json()
    assert not empty["strategies"] and not empty["strategy"]["enabled"]
    first = client.post(
        "/api/strategies", json=empty["strategy"] | {"name": "自选配置", "enabled": True}
    )
    assert first.status_code == 201 and first.json()["id"] == "main"
    original = client.get("/api/state").json()["strategy"]
    assert not original["enabled"]
    create = client.post(
        "/api/strategies", json=original | {"name": "策略乙", "update_quotes": True}
    )
    assert create.status_code == 201
    key = create.json()["id"]
    assert key != "main"
    url = "/api/state?strategy_id=" + key
    other = client.get(url).json()["strategy"]
    assert other["name"] == "策略乙" and not other["enabled"] and not other["update_quotes"]
    assert (
        client.post(
            "/api/accounts", json={"name": "国金自用", "provider": "guojin", "strategy_id": key}
        ).status_code
        == 201
    )
    assert client.get("/api/state").json()["strategy"] == original
    assert client.put("/api/strategy", json=other).status_code == 422
    saved = client.get(url).json()["strategy"]
    assert len(saved["channels"]) == 1 and saved["channels"][0]["provider"] == "guojin"
    assert client.post("/api/clients/mirror", json={}).status_code == 422
    apps = client.get("/api/clients").json()
    assert set(apps) == {"guojin", "mac", "mac_direct", "ths"}
    for client_id in ("jd", "cinda", "world"):
        assert client.post("/api/clients/" + client_id, json={}).status_code == 422
    assert apps["guojin"]["store"] == "https://apps.apple.com/cn/app/id1290615465?mt=12"
    path = tmp_path / "strategies.sqlite3"
    path.write_bytes(client.get("/api/backup").content)
    restore(path, tmp_path / "checked")
    with Database(tmp_path / "checked").txn() as c:
        assert [s.id for s in strategies(c)] == ["main", key]
        assert strategies(c)[1].channels[0].provider == "guojin"


def test_quotes_and_lots_are_read_only_and_reject_ambiguous_input(client, monkeypatch):
    from quantagent.market import PublicData
    from quantagent.strategy import Strategy

    # The test cases below require the original four target keys.
    assert (
        client.post("/api/strategies", json=Strategy().model_dump(mode="json")).status_code == 201
    )

    observed = []

    def lookup(self, query):
        observed.append(query)
        return {"items": [{"symbol": "518880.SH", "name": "测试 ETF"}]}

    def pricing(self, kind, asset):
        observed.append(asset["symbol"])
        assert kind == "quotes" and set(asset) == {"category", "symbol"}
        return [
            {
                "symbol": asset["symbol"],
                "day": str(today()),
                "price": "7.380",
                "url": "https://example.com",
                "source": "测试",
            }
        ]

    monkeypatch.setattr(PublicData, "fund_search", lookup)
    monkeypatch.setattr(PublicData, "fetch", pricing)
    before = client.get("/api/state").json()
    case = {
        "strategy_id": "main",
        "version": before["strategy"]["version"],
        "capital": "100000",
        "items": [{"key": t["key"]} for t in before["strategy"]["targets"]],
    }
    for symbol in ["TEST.US", "CIB.GOLD", "518880.SZ", "http://127.0.0.1:8888", "账户号"]:
        assert client.post("/api/funds/quote", json={"symbol": symbol}).status_code == 422
    assert observed == []
    assert (
        client.post("/api/funds/quote", json={"symbol": "518880.SH", "balance": 2000}).status_code
        == 422
    )
    assert client.post("/api/funds/quote", json={"symbol": "501300.SH"}).status_code == 422
    assert observed == ["501300.SH"]
    result = client.post("/api/funds/quote", json={"symbol": "518880.SH"}).json()
    assert result["price"] == "7.380"
    case["items"][1].update({"symbol": "518880.SH", "price": result["price"]})
    out = client.post("/api/lots", json=case)
    assert out.status_code == 200 and out.json()["rows"][1]["quantity"] == "3300"
    assert client.post("/api/lots", json=case | {"version": 42}).status_code == 422
    for invalid in [
        {"symbol": "518880.SH", "price": 1},
        {"symbol": "159998.SZ", "price": "1.0001"},
        {"price": 1},
        {"key": "gold"},
    ]:
        case["items"][0] = {"key": "nasdaq"} | invalid
        assert client.post("/api/lots", json=case).status_code == 422
    after = client.get("/api/state").json()
    for key in ["strategy", "assets", "portfolio", "quotes", "checks", "months"]:
        assert after[key] == before[key], key
    assert observed == ["501300.SH", "518880.SH", "518880.SH"]


def test_listing_endpoint_accepts_no_credentials_or_portfolio_fields(client, monkeypatch):
    from quantagent import listings

    calls = []

    def report():
        calls.append(True)
        return {"markets": []}

    monkeypatch.setattr(listings, "report", report)
    assert client.post("/api/funds/listings", json={"symbol": "518880.SH"}).status_code == 422
    assert not calls
    assert client.post("/api/funds/listings", json={}).json() == {"markets": []}
    assert len(calls) == 1


def test_private_launch_file_is_replaced_and_removed_on_shutdown(tmp_path):
    import json
    import os
    import subprocess
    import sys

    # The CLI checks index.html even in no-browser mode. No frontend build required for this test.
    (tmp_path / "index.html").touch()
    access = tmp_path / ".access.json"
    access.write_text("stale")
    args = [
        sys.executable,
        "-c",
        "import quantagent.__main__ as cli; import quantagent.server as web; web.WEB=cli.home(); cli.main()",
        "--no-open",
        "--port",
        "0",
    ]
    env = {
        **os.environ,
        "QUANTAGENT_HOME": str(tmp_path),
        "QUANTAGENT_NO_MODEL": "1",
        "QUANTAGENT_LOCAL_URL": "",
    }
    with subprocess.Popen(
        args, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
    ) as proc:
        try:
            for _ in range(180):
                if (access.exists() and access.read_text() != "stale") or proc.poll() is not None:
                    break
                time.sleep(0.05)
            info = json.loads(access.read_text())
            assert info["port"] > 0 and len(info["token"]) >= 32
            assert access.stat().st_mode & 0o077 == 0
            again = subprocess.run(
                args, env=env, capture_output=True, text=True, check=True, timeout=8
            )
            assert str(info["port"]) in again.stdout and info["token"] not in again.stdout
            assert json.loads(access.read_text()) == info
            proc.stdin.close()
            time.sleep(0.2)
            assert proc.poll() is None
        finally:
            if proc.poll() is None:
                proc.terminate()
            try:
                proc.wait(timeout=8)
            except subprocess.TimeoutExpired:
                proc.kill()
                raise
        assert not access.exists()
        assert info["token"] not in proc.stdout.read()


def test_failed_startup_never_reuses_an_old_capability(tmp_path, monkeypatch):
    from quantagent import server as cli
    from quantagent.db import save_setting

    access = tmp_path / ".access.json"
    access.write_text("stale")
    monkeypatch.setattr(cli, "WEB", tmp_path)
    (tmp_path / "index.html").touch()
    with Database(tmp_path).txn(write=True) as c:
        save_setting(c, "practice", True)
    with pytest.raises(Problem, match="模拟账本"):
        cli.serve(tmp_path, 0, True, False)
    assert not access.exists()


def test_clean_install_has_no_institution_default_plan_or_monthly_advice(client, db):
    from quantagent.research import monthly_facts

    state = client.get("/api/state").json()
    assert not state["strategies"] and not state["months"] and not state["tasks"]
    assert not state["portfolio"]["accounts"] and not state["assets"]
    assert not state["plan"]["orders"] and not state["plan"]["live"]
    assert not state["status"]["model"]
    with db.txn() as c:
        facts = monthly_facts(c)
        assert len(facts) == 1 and "尚未创建" in facts[0]["text"]
        assert not c.execute("SELECT key FROM settings WHERE key LIKE 'strategy%'").fetchone()
    assert (
        client.post(
            "/api/accounts", json={"name": "测试银行", "currency": "USD", "provider": "cib"}
        ).status_code
        == 422
    )
    assert client.post("/api/accounts", json={"name": "现金", "balance": "20"}).status_code == 201
    assert (
        client.post("/api/accounts", json={"name": "证券乙", "provider": "ths"}).status_code == 201
    )
    after = client.get("/api/state").json()
    assert not after["strategies"] and not after["months"]
    assert len(after["portfolio"]["accounts"]) == 2
    assert [a["provider"] for a in after["portfolio"]["accounts"]] == [None, "ths"]


def test_streamed_restore_creates_a_separate_verified_book(client, monkeypatch, tmp_path):
    import sqlite3
    from io import BytesIO, TextIOWrapper
    from pathlib import Path

    assert (
        client.post("/api/accounts", json={"name": "现金", "balance": "321.65"}).status_code == 201
    )
    data = client.get("/api/backup").content
    book = tmp_path / "streamed"
    monkeypatch.setattr("sys.stdin", TextIOWrapper(BytesIO(data)))
    restore(Path("-"), book)
    with Database(book).txn() as c:
        assert c.execute("SELECT name FROM accounts").fetchone()[0] == "现金"
    with pytest.raises(Problem):
        restore(Path("-"), book)
    monkeypatch.setattr("sys.stdin", TextIOWrapper(BytesIO(b"wrong format")))
    with pytest.raises((Problem, sqlite3.DatabaseError)):
        restore(Path("-"), tmp_path / "invalid")
    assert not (tmp_path / "invalid").exists()


@pytest.mark.parametrize(
    "environment", [{"container": True}, {"preview": "sample"}, {"preview": "empty"}]
)
def test_isolated_web_hosts_never_probe_or_open_native_clients(db, monkeypatch, environment):
    from quantagent import connections

    monkeypatch.setattr(connections, "supports_clients", lambda: True)
    monkeypatch.setattr(
        connections, "clients", lambda: pytest.fail("probed installed applications")
    )
    monkeypatch.setattr(connections, "launch", lambda *_: pytest.fail("opened application"))
    monkeypatch.setattr(connections, "vision_available", lambda: pytest.fail("probed OCR tools"))
    app = create_app(db, TOKEN, start_worker=False, **environment)
    with TestClient(app, base_url=HOST, headers=HEADERS) as client:
        status = client.get("/api/state").json()["status"]
        assert not status["client_handoff"] and not status["vision"]
        assert client.get("/api/clients").json() == {}
        assert client.post("/api/clients/ths", json={}).status_code in (403, 422)
