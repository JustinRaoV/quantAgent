"""Explicit opt-in, no model downloads, no background service discovery."""

import json

import httpx
import pytest

from quantagent.db import Problem
from quantagent.model import LocalModel, ModelFailure, structure


def test_no_model_by_default_or_in_an_isolated_preview(tmp_path, monkeypatch):
    monkeypatch.delenv("QUANTAGENT_NO_MODEL", raising=False)
    monkeypatch.delenv("QUANTAGENT_LOCAL_URL", raising=False)
    monkeypatch.setenv("HOME", str(tmp_path))
    model = LocalModel()
    assert not model.available and model.client is None
    with pytest.raises(ModelFailure, match="未启用"):
        model.ask("test", {}, {})
    assert not list(tmp_path.iterdir())
    monkeypatch.setenv("QUANTAGENT_LOCAL_URL", "http://127.0.0.1:8080/v1")
    monkeypatch.setenv("QUANTAGENT_LOCAL_MODEL", "test")
    assert not LocalModel(enabled=False).available
    monkeypatch.setenv("QUANTAGENT_NO_MODEL", "1")
    assert not LocalModel().available


@pytest.mark.parametrize(
    "url, name",
    [
        ("http://127.0.0.1:99999", "test"),
        ("http://127.0.0.1:8711", "   "),
        ("http://127.0.0.1:9000/api", "test"),
        ("http://127.0.0.1?v=1", "test"),
        ("http://user@127.0.0.1", "test"),
        ("http://example.org", "test"),
    ],
)
def test_local_only(monkeypatch, url, name):
    monkeypatch.delenv("QUANTAGENT_NO_MODEL", raising=False)
    monkeypatch.setenv("QUANTAGENT_LOCAL_URL", url)
    monkeypatch.setenv("QUANTAGENT_LOCAL_MODEL", name)
    with pytest.raises(Problem, match="本机"):
        LocalModel()


@pytest.mark.parametrize("host", ["127.0.0.1", "[::1]"])
def test_structured_replies_are_explicit_and_local(monkeypatch, host):
    base = f"http://{host}:8080"
    monkeypatch.delenv("QUANTAGENT_NO_MODEL", raising=False)
    monkeypatch.setenv("QUANTAGENT_LOCAL_URL", base + "/v1/")
    monkeypatch.setenv("QUANTAGENT_LOCAL_MODEL", "test")
    client = httpx.Client
    schema = structure(summary={"type": "string"})

    def handler(request):
        assert str(request.url) == base + "/v1/chat/completions"
        body = json.loads(request.read())
        assert (
            body["model"] == "test" and body["response_format"]["json_schema"]["schema"] == schema
        )
        return httpx.Response(
            200, json={"choices": [{"message": {"content": json.dumps({"summary": "ok"})}}]}
        )

    def fake(**kw):
        assert not kw["trust_env"] and not kw["follow_redirects"]
        return client(**kw, transport=httpx.MockTransport(handler))

    monkeypatch.setattr(httpx, "Client", fake)
    model = LocalModel()
    assert model.available and model.client is None
    assert model.ask("summarize", {"count": 1}, schema) == {"summary": "ok"}
    model.close()
    assert model.client is None
