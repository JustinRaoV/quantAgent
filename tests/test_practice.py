"""The offline exercise must be repeatable and incapable of seeding an investor's ledger."""

from decimal import Decimal

import pytest
from fastapi.testclient import TestClient

from quantagent.allocation.practice import Practice, practice
from quantagent.api import create_app


@pytest.fixture
def client(db):
    token = "test-local-capability-for-practice"
    with TestClient(
        create_app(db, token, start_worker=False),
        base_url="http://127.0.0.1:8765",
        headers={"Authorization": f"Bearer {token}"},
    ) as session:
        yield session


def test_replay_is_local_and_read_only(client, db, monkeypatch):
    def offline(*args, **kwargs):
        pytest.fail("Synthetic practice must not contact a market provider")

    monkeypatch.setattr("socket.socket.connect", offline)
    before = client.get("/api/state").json()
    files = set(db.folder.rglob("*"))
    preview = client.get("/api/practice").json()
    assert preview["synthetic"] is True
    assert preview["config"] == {"capital": 100_000, "weights": [25] * 4, "frequency": "monthly"}
    assert preview == client.post("/api/practice", json=preview["config"]).json()
    series = preview["curve"]
    assert len(series) == 522
    assert sorted(set(item["month"] for item in series)) == list(range(1, 25))
    assert min(item["loss"] for item in series) == preview["max_drawdown"]
    assert series[-1]["gain"] == preview["return_pct"]
    assert float(preview["ending"]) == pytest.approx(1_000 * (100 + preview["return_pct"]))
    assert Decimal(preview["trade_cost"]) > 0
    hold = client.post("/api/practice", json={"frequency": "hold"}).json()
    assert hold["trade_count"] == 4 < preview["trade_count"]
    assert hold["curve"] != series
    assert [item["symbol"] for item in hold["positions"]] == [
        "513100.SH",
        "518880.SH",
        "511010.SH",
        "512890.SH",
    ]
    after = client.get("/api/state").json()
    for key in ("portfolio", "strategies", "runs"):
        assert before[key] == after[key]
    assert files == set(db.folder.rglob("*"))


def test_practice_enforces_round_lots_and_reports_cash():
    small = practice(Practice(capital=10000, weights=[0, 0, 100, 0], frequency="hold"))
    assert not any(position["shares"] for position in small["positions"])
    assert small["opening_cash"] == small["ending"] == 10000
    assert small["trade_cost"] == small["max_drawdown"] == small["trade_count"] == 0


@pytest.mark.parametrize(
    "invalid",
    [
        {"weights": [50, 50]},
        {"weights": [50, 51, 0, -1]},
        {"weights": [1, 2, 3, 4]},
        {"weights": [True, 0, 99, 0]},
        {"weights": [0.5, 0.5, 99, 0]},
        {"capital": 9999},
        {"capital": "100000"},
        {"frequency": "daily"},
        {"account": 1},
    ],
)
def test_practice_input_boundary(client, invalid):
    assert client.post("/api/practice", json=invalid).status_code == 422
