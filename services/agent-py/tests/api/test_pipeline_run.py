"""Tests for POST /pipeline/run — fire-and-forget cycle trigger.

The endpoint must:
  - return immediately with a freshly minted cycle_id and status="started"
  - schedule the orchestrator on the asyncio loop (NOT block the request)
  - tolerate missing/empty body (default as_of = today)
"""
import re
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture
def client():
    return TestClient(app)


def test_pipeline_run_returns_cycle_id_and_started_status(client):
    # We don't want the real orchestrator to fire (no DuckDB, no LLM key).
    with patch("app.main._run_pipeline_background", return_value=None) as m:
        resp = client.post("/pipeline/run", json={})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "started"
    # cycle id format: cycle-YYYYMMDDhhmmss (UTC seconds resolution).
    assert re.fullmatch(r"cycle-\d{14}", body["cycle_id"]), body["cycle_id"]
    # The background coroutine was scheduled exactly once.
    assert m.call_count == 1
    cycle_arg = m.call_args.args[0]
    assert cycle_arg == body["cycle_id"]


def test_pipeline_run_accepts_as_of(client):
    with patch("app.main._run_pipeline_background", return_value=None) as m:
        resp = client.post("/pipeline/run", json={"as_of": "2024-06-15"})
    assert resp.status_code == 200
    # The as_of we passed flows through to the background task.
    assert m.call_args.args[1].isoformat() == "2024-06-15"


def test_pipeline_run_rejects_bad_as_of(client):
    resp = client.post("/pipeline/run", json={"as_of": "not-a-date"})
    assert resp.status_code == 422  # FastAPI validation error
