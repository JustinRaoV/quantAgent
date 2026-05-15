"""Tests for spike S3: 10-ticker mini-pipeline cost validation.

The S3 spike script lives at <repo>/scripts/spike/s3_cost_check.py and is
exercised in mock mode (no real LLM) by these tests. The mock path stubs
all 8 agents (Fundamental, Technical, News, Industry, Bull, Bear, Risk, PM)
with deterministic synthetic responses + simulated `usage` records consistent
with realistic prompt sizes for each agent's tier. The real "per-ticker cost
within 20% of ¥0.12" pass criterion from plan §S3 is DEFERRED — synthetic
costs aren't a substitute for real Anthropic billing data.

Schema target (from plan §4.4 LLMClient.call):
    text: str, usage: {input_tokens, output_tokens, cost_cny, model}
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

import pytest

# ── Locate the spike script and import it as a module ────────────────────────
REPO_ROOT = Path(__file__).resolve().parents[4]
SPIKE_SCRIPT = REPO_ROOT / "scripts" / "spike" / "s3_cost_check.py"


def _load_spike_module():
    """Load scripts/spike/s3_cost_check.py as `s3_cost`."""
    assert SPIKE_SCRIPT.exists(), f"missing spike script at {SPIKE_SCRIPT}"
    spec = importlib.util.spec_from_file_location("s3_cost", SPIKE_SCRIPT)
    module = importlib.util.module_from_spec(spec)
    sys.modules["s3_cost"] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def s3():
    return _load_spike_module()


# 10-ticker watchlist verbatim from plan §S2 / §S3.
WATCHLIST = [
    "600519.SH",
    "000001.SZ",
    "000858.SZ",
    "300750.SZ",
    "600036.SH",
    "601318.SH",
    "000725.SZ",
    "002594.SZ",
    "600276.SH",
    "300059.SZ",
]

# 8 agent slots from plan §5.x — analysts ×4, debate ×2, risk, pm.
ALL_AGENTS = {
    "fundamental",
    "technical",
    "news",
    "industry",
    "bull",
    "bear",
    "risk",
    "pm",
}

# Per plan §4.4, these are the default tiers — keep this in lock-step.
EXPECTED_TIER_FOR_AGENT = {
    "fundamental": "haiku",
    "technical": "haiku",
    "news": "haiku",
    "industry": "haiku",
    "bull": "sonnet",
    "bear": "sonnet",
    "risk": "sonnet",
    "pm": "opus",
}


# ── Tests ────────────────────────────────────────────────────────────────────


def test_watchlist_constant_matches_plan(s3):
    """Spike script must hard-code the 10 watchlist symbols from plan §S2."""
    assert sorted(s3.WATCHLIST) == sorted(WATCHLIST)
    assert len(s3.WATCHLIST) == 10


def test_agent_tier_mapping_matches_plan(s3):
    """Agent → tier mapping must match plan §4.4 verbatim.

    Drift here means cost calc is wrong (an analyst priced as Sonnet, etc.),
    which is the whole point of this spike.
    """
    for agent, expected_tier in EXPECTED_TIER_FOR_AGENT.items():
        assert s3.AGENT_TIER[agent] == expected_tier, (
            f"agent {agent!r} expected tier {expected_tier!r}, "
            f"got {s3.AGENT_TIER[agent]!r}"
        )
    # No extra agents leaking in.
    assert set(s3.AGENT_TIER.keys()) == ALL_AGENTS


def test_pricing_table_matches_plan(s3):
    """Pricing table (USD per 1M tokens) must match plan §4.4 verbatim.

    Plan: Haiku 3/15, Sonnet 15/75, Opus 105/525. CNY conversion 7.2.
    """
    assert s3.PRICING_USD_PER_M["haiku"] == (3, 15)
    assert s3.PRICING_USD_PER_M["sonnet"] == (15, 75)
    assert s3.PRICING_USD_PER_M["opus"] == (105, 525)
    assert s3.USD_TO_CNY == 7.2


def test_cost_calculation_matches_pricing_table(s3):
    """`_cost_cny` must price each tier per the table.

    Use round numbers to avoid floating-point ambiguity:
      - Haiku 1M in + 1M out = (3 + 15) USD = 18 USD = 129.6 CNY
      - Sonnet 1M in + 1M out = (15 + 75) USD = 90 USD = 648 CNY
      - Opus 1M in + 1M out = (105 + 525) USD = 630 USD = 4536 CNY
    """
    assert abs(s3._cost_cny("haiku", 1_000_000, 1_000_000) - 129.6) < 1e-6
    assert abs(s3._cost_cny("sonnet", 1_000_000, 1_000_000) - 648.0) < 1e-6
    assert abs(s3._cost_cny("opus", 1_000_000, 1_000_000) - 4536.0) < 1e-6


def test_cost_calculation_handles_asymmetric_io(s3):
    """input vs output should be priced independently (output is ~5× input)."""
    # Haiku: 1M input only → 3 USD → 21.6 CNY
    assert abs(s3._cost_cny("haiku", 1_000_000, 0) - 21.6) < 1e-6
    # Haiku: 1M output only → 15 USD → 108 CNY
    assert abs(s3._cost_cny("haiku", 0, 1_000_000) - 108.0) < 1e-6


def test_cost_calculation_rejects_unknown_tier(s3):
    """Unknown tier must raise — silent KeyError or 0 would mask drift."""
    with pytest.raises((KeyError, ValueError)):
        s3._cost_cny("unknown-tier", 100, 100)


def test_mock_llm_call_returns_expected_schema(s3):
    """`MockLLMClient.call(...)` returns (text:str, usage:dict) with required keys."""
    client = s3.MockLLMClient()
    text, usage = client.call(
        agent="fundamental",
        system="sys prompt",
        user="user prompt for 600519.SH",
    )
    assert isinstance(text, str)
    assert text  # non-empty
    assert isinstance(usage, dict)
    # Required keys per plan §4.4 LLMClient contract.
    for key in ("input_tokens", "output_tokens", "cost_cny", "model"):
        assert key in usage, f"usage missing required key {key!r}"
    assert isinstance(usage["input_tokens"], int)
    assert isinstance(usage["output_tokens"], int)
    assert isinstance(usage["cost_cny"], float)
    assert isinstance(usage["model"], str)
    assert usage["input_tokens"] > 0
    assert usage["output_tokens"] > 0
    assert usage["cost_cny"] > 0


def test_mock_llm_records_calls(s3):
    """`MockLLMClient.record` accumulates one entry per call for cost rollup."""
    client = s3.MockLLMClient()
    assert client.record == []
    client.call(agent="fundamental", system="s", user="u for 600519.SH")
    client.call(agent="bull", system="s", user="u for 600519.SH")
    assert len(client.record) == 2
    assert client.record[0]["agent"] == "fundamental"
    assert client.record[1]["agent"] == "bull"


def test_mock_llm_text_is_json_serializable(s3):
    """Mock text must be JSON-loadable so downstream agents can chain on it.

    The pipeline passes analyst text into bull/bear and bull/bear text into
    risk; that wiring needs structured shape, not free prose.
    """
    client = s3.MockLLMClient()
    text, _ = client.call(agent="fundamental", system="s", user="for 600519.SH")
    payload = json.loads(text)  # must not raise
    assert isinstance(payload, dict)


def test_mock_llm_call_is_deterministic(s3):
    """Two MockLLMClient instances must produce identical (text, usage) for the
    same (agent, user). Determinism is anchored by the user prompt, since the
    spike script puts the symbol/cycle key into the user prompt.
    """
    c1 = s3.MockLLMClient()
    c2 = s3.MockLLMClient()
    t1, u1 = c1.call(agent="fundamental", system="x", user="for 600519.SH")
    t2, u2 = c2.call(agent="fundamental", system="x", user="for 600519.SH")
    assert t1 == t2
    assert u1 == u2


def test_mock_llm_uses_correct_model_per_agent(s3):
    """Each agent must map to its tier-correct model in the usage record."""
    client = s3.MockLLMClient()
    _, fund_usage = client.call(agent="fundamental", system="s", user="for 600519.SH")
    _, bull_usage = client.call(agent="bull", system="s", user="for 600519.SH")
    _, pm_usage = client.call(agent="pm", system="s", user="for cycle-1")
    # Don't lock the exact model id (it'll change with releases), just the tier.
    assert "haiku" in fund_usage["model"].lower()
    assert "sonnet" in bull_usage["model"].lower()
    assert "opus" in pm_usage["model"].lower()


def test_mock_llm_token_counts_are_in_realistic_ranges(s3):
    """Simulated input/output token counts must be in the right ballpark per tier.

    Plan-task spec: analyst (haiku) ~1500 in / 400 out; bull/bear (sonnet) ~2500 in
    / 600 out; risk (sonnet) ~3000 in / 300 out; PM (opus, batched) ~12000 in /
    1500 out. We allow ±50% slop so the deterministic seeding can vary, but
    should NOT, e.g., Sonnet usage of 100 input tokens.
    """
    client = s3.MockLLMClient()
    # Analyst (haiku) — expect ~1500 input
    _, fund = client.call(agent="fundamental", system="s", user="for 600519.SH")
    assert 750 <= fund["input_tokens"] <= 2250, (
        f"fundamental input_tokens {fund['input_tokens']} outside realistic range"
    )
    assert 200 <= fund["output_tokens"] <= 600
    # Bull (sonnet) — expect ~2500 input
    _, bull = client.call(agent="bull", system="s", user="for 600519.SH")
    assert 1250 <= bull["input_tokens"] <= 3750
    # PM (opus, batch) — expect ~12000 input
    _, pm = client.call(agent="pm", system="s", user="for cycle-1")
    assert 6000 <= pm["input_tokens"] <= 18000


def test_run_pipeline_produces_all_artifacts(s3):
    """Pipeline must produce 7 per-ticker artifacts (fund, tech, news, ind,
    bull, bear, risk) for each ticker + a single PM call for the cycle.
    """
    tickers = WATCHLIST[:3]  # use 3 tickers for fast tests
    client = s3.MockLLMClient()
    result = s3.run_pipeline(tickers=tickers, llm=client)
    assert "per_ticker" in result
    assert "pm_decisions" in result
    assert "totals" in result
    assert "per_agent" in result

    # 3 tickers × 7 per-ticker agents = 21 ticker calls; +1 PM = 22 total
    expected_calls = 3 * 7 + 1
    assert result["totals"]["calls"] == expected_calls
    assert len(client.record) == expected_calls

    # Each ticker has all 7 per-ticker artifacts
    for ticker in tickers:
        assert ticker in result["per_ticker"]
        per_ticker = result["per_ticker"][ticker]
        for agent in ("fundamental", "technical", "news", "industry",
                       "bull", "bear", "risk"):
            assert agent in per_ticker, (
                f"{ticker} missing {agent} artifact: {list(per_ticker.keys())}"
            )

    # PM is invoked once per cycle (not per-ticker)
    assert isinstance(result["pm_decisions"], list)
    assert len(result["pm_decisions"]) >= 1


def test_run_pipeline_total_call_count_for_full_watchlist(s3):
    """10 tickers × 7 per-ticker agents + 1 PM = 71 calls. Plan-spec invariant."""
    client = s3.MockLLMClient()
    result = s3.run_pipeline(tickers=WATCHLIST, llm=client)
    assert result["totals"]["calls"] == 71, (
        f"expected 71 total calls (10*7 + 1), got {result['totals']['calls']}"
    )
    # Per-agent breakdown: 10 each for the 7 ticker agents, 1 for PM.
    per_agent = result["per_agent"]
    for agent in ("fundamental", "technical", "news", "industry",
                   "bull", "bear", "risk"):
        assert per_agent[agent]["calls"] == 10, (
            f"{agent} expected 10 calls, got {per_agent[agent]['calls']}"
        )
    assert per_agent["pm"]["calls"] == 1


def test_run_pipeline_totals_sum_to_per_agent(s3):
    """Top-level totals must equal sum of per-agent rollups (sanity)."""
    client = s3.MockLLMClient()
    result = s3.run_pipeline(tickers=WATCHLIST[:5], llm=client)
    total_in = sum(v["input_tokens"] for v in result["per_agent"].values())
    total_out = sum(v["output_tokens"] for v in result["per_agent"].values())
    total_cost = sum(v["cost_cny"] for v in result["per_agent"].values())
    assert result["totals"]["input_tokens"] == total_in
    assert result["totals"]["output_tokens"] == total_out
    assert abs(result["totals"]["cost_cny"] - total_cost) < 1e-9


def test_run_pipeline_is_deterministic(s3):
    """Same tickers + fresh client must produce identical totals + cost."""
    c1 = s3.MockLLMClient()
    c2 = s3.MockLLMClient()
    r1 = s3.run_pipeline(tickers=WATCHLIST, llm=c1)
    r2 = s3.run_pipeline(tickers=WATCHLIST, llm=c2)
    assert r1["totals"] == r2["totals"]
    assert r1["per_agent"] == r2["per_agent"]


def test_run_pipeline_empty_tickers_raises(s3):
    """Empty tickers list is an impossible input — raise loudly per S1/S2 pattern."""
    client = s3.MockLLMClient()
    with pytest.raises(ValueError, match="tickers"):
        s3.run_pipeline(tickers=[], llm=client)


def test_run_pipeline_passes_analyst_outputs_into_debate(s3):
    """Bull/Bear's user prompt must reference the analyst reports for that ticker.

    Without this, the cost simulation is meaningless — a real Bull call carries
    the four analyst reports as context, which is why its tier is Sonnet.
    """
    tickers = ["600519.SH"]
    client = s3.MockLLMClient()
    s3.run_pipeline(tickers=tickers, llm=client)
    # Find the bull call in the record
    bull_calls = [r for r in client.record if r["agent"] == "bull"]
    assert len(bull_calls) == 1
    bull_user = bull_calls[0]["user"]
    # The user prompt should mention all 4 analyst report agents (the bull
    # consumes them as input).
    for analyst in ("fundamental", "technical", "news", "industry"):
        assert analyst in bull_user.lower(), (
            f"bull prompt missing {analyst!r} reference: {bull_user[:200]}"
        )


def test_run_pipeline_passes_debate_into_risk(s3):
    """Risk's prompt must reference both bull and bear outputs."""
    client = s3.MockLLMClient()
    s3.run_pipeline(tickers=["600519.SH"], llm=client)
    risk_calls = [r for r in client.record if r["agent"] == "risk"]
    assert len(risk_calls) == 1
    risk_user = risk_calls[0]["user"].lower()
    assert "bull" in risk_user
    assert "bear" in risk_user


def test_run_pipeline_pm_sees_all_tickers(s3):
    """PM is the batched call — its prompt must mention every ticker's bundle."""
    client = s3.MockLLMClient()
    tickers = WATCHLIST[:5]
    s3.run_pipeline(tickers=tickers, llm=client)
    pm_calls = [r for r in client.record if r["agent"] == "pm"]
    assert len(pm_calls) == 1
    pm_user = pm_calls[0]["user"]
    for ticker in tickers:
        assert ticker in pm_user, f"PM prompt missing ticker {ticker!r}"


def test_main_mock_writes_json_with_target_schema(s3, tmp_path):
    """End-to-end: --mock run writes /tmp/spike_costs.json with required fields."""
    out = tmp_path / "spike_costs.json"
    rc = s3.main(["--mock", "--out", str(out)])
    assert rc == 0
    assert out.exists()
    payload = json.loads(out.read_text())
    # Required top-level keys for the spike report to quote.
    for key in ("watchlist", "totals", "per_agent", "per_ticker", "pm_decisions"):
        assert key in payload, f"output JSON missing {key!r}"
    assert payload["totals"]["calls"] == 71


def test_main_output_is_deterministic_across_processes(s3, tmp_path):
    """Two subprocess runs of the spike script must produce byte-identical JSON.

    Same regression S1/S2 had: don't key off CPython's randomized hash().
    """
    out1 = tmp_path / "run1.json"
    out2 = tmp_path / "run2.json"
    common_args = [sys.executable, str(SPIKE_SCRIPT), "--mock"]
    subprocess.run(common_args + ["--out", str(out1)], check=True)
    subprocess.run(common_args + ["--out", str(out2)], check=True)
    h1 = hashlib.sha256(out1.read_bytes()).hexdigest()
    h2 = hashlib.sha256(out2.read_bytes()).hexdigest()
    assert h1 == h2, f"output differs across processes: {h1} vs {h2}"


def test_live_mode_is_not_silently_executed(s3):
    """--live must NOT silently invoke the real Anthropic SDK — guardrail."""
    with pytest.raises((NotImplementedError, SystemExit)):
        s3.main(["--live", "--out", "/tmp/should_not_exist_s3.json"])


def test_live_path_raises_before_io(s3, tmp_path):
    """The --live path must raise NotImplementedError BEFORE writing any file.

    Same invariant S1/S2 enforce — the live entry-point guards against
    accidental real-API charges.
    """
    out = tmp_path / "should_not_exist.json"
    with pytest.raises((NotImplementedError, SystemExit)):
        s3.main(["--live", "--out", str(out)])
    assert not out.exists(), (
        f"--live wrote {out} before raising; live path must guard before any I/O"
    )
