from unittest.mock import MagicMock, patch

import pytest

from app.llm.client import LLMClient, tier_for_agent


def test_tier_for_agent_default(monkeypatch):
    monkeypatch.delenv("AGENT_FUNDAMENTAL_TIER", raising=False)
    monkeypatch.delenv("AGENT_PM_TIER", raising=False)
    assert tier_for_agent("fundamental") == "haiku"
    assert tier_for_agent("pm") == "opus"


def test_tier_env_override(monkeypatch):
    monkeypatch.setenv("AGENT_FUNDAMENTAL_TIER", "sonnet")
    assert tier_for_agent("fundamental") == "sonnet"


def test_tier_invalid_env_falls_back_to_default(monkeypatch):
    monkeypatch.setenv("AGENT_FUNDAMENTAL_TIER", "wibble")
    assert tier_for_agent("fundamental") == "haiku"


def test_missing_api_key_raises_runtime_error(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    with pytest.raises(RuntimeError, match="ANTHROPIC_API_KEY"):
        LLMClient()


def test_call_uses_tier_model(monkeypatch):
    monkeypatch.delenv("AGENT_FUNDAMENTAL_TIER", raising=False)
    fake_resp = MagicMock()
    fake_resp.content = [MagicMock(text="ok")]
    fake_resp.usage = MagicMock(input_tokens=100, output_tokens=50)
    with patch("app.llm.client.Anthropic") as M:
        M.return_value.messages.create.return_value = fake_resp
        c = LLMClient(api_key="x")
        text, usage = c.call(agent="fundamental", system="s", user="u")
    assert text == "ok"
    assert usage["model"] == "claude-haiku-4-5-20251001"
    assert usage["cost_cny"] > 0
    assert usage["input_tokens"] == 100
    assert usage["output_tokens"] == 50
