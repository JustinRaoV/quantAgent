"""Tests for spike S4: end-to-end on historical date with schema validation.

The S4 spike script lives at <repo>/scripts/spike/s4_e2e_validate.py and is
exercised in mock mode (no real LLM, no network) by these tests. It pre-fetches
synthetic point-in-time fixtures (financials + news ≤ as_of + OHLCV up to
as_of) for 5 tickers, runs the same sequential mini-pipeline as S3, and
validates each agent's output against the draft Pydantic schemas in
``scripts/spike/s4_schemas.py``.

Pass criterion (plan §S4): all 5 × 8 = 40 schema validations succeed within
1 retry-with-feedback per agent. The mock failure schedule deliberately
forces at least one agent to fail-then-recover so the retry path is
exercised, not dead code.
"""

from __future__ import annotations

import hashlib
import importlib.util
import json
import subprocess
import sys
from datetime import date
from pathlib import Path

import pytest

# ── Locate spike scripts and load as modules ─────────────────────────────────

REPO_ROOT = Path(__file__).resolve().parents[4]
SPIKE_DIR = REPO_ROOT / "scripts" / "spike"
SPIKE_SCRIPT = SPIKE_DIR / "s4_e2e_validate.py"
SCHEMAS_SCRIPT = SPIKE_DIR / "s4_schemas.py"


def _load_module(path: Path, name: str):
    """Load a python file as a named module."""
    assert path.exists(), f"missing spike file at {path}"
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


@pytest.fixture
def s4_schemas():
    # Ensure spike dir is on sys.path so `from s4_schemas import …` works
    # inside s4_e2e_validate.py.
    if str(SPIKE_DIR) not in sys.path:
        sys.path.insert(0, str(SPIKE_DIR))
    return _load_module(SCHEMAS_SCRIPT, "s4_schemas")


@pytest.fixture
def s4(s4_schemas):  # depends on schemas being loaded first
    return _load_module(SPIKE_SCRIPT, "s4_e2e")


# 5-ticker watchlist from plan §S4 (first 5 of S2/S3 watchlist).
WATCHLIST_5 = [
    "600519.SH",
    "000001.SZ",
    "000858.SZ",
    "300750.SZ",
    "600036.SH",
]


# ── 1. Schema construction tests ─────────────────────────────────────────────


def test_fundamental_report_minimal_valid(s4_schemas):
    r = s4_schemas.FundamentalReport(
        score=80,
        key_metrics={"roe": 0.18},
        concerns=["margin compression"],
        thesis="Solid franchise.",
        confidence=70,
    )
    assert r.score == 80
    assert r.confidence == 70


def test_fundamental_report_score_range_enforced(s4_schemas):
    """score > 100 must reject — clamps the model from going off-rails."""
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        s4_schemas.FundamentalReport(
            score=150,
            key_metrics={},
            concerns=[],
            thesis="x",
            confidence=50,
        )


def test_technical_report_regime_enum_enforced(s4_schemas):
    from pydantic import ValidationError

    s4_schemas.TechnicalReport(
        regime="trending",
        signal_strength=60,
        key_levels={"support": 30.0},
        indicators={"rsi_14": 65.0},
    )
    with pytest.raises(ValidationError):
        s4_schemas.TechnicalReport(
            regime="moonshot",  # not in the enum
            signal_strength=60,
            key_levels={},
            indicators={},
        )


def test_material_event_event_type_enum_enforced(s4_schemas):
    from pydantic import ValidationError

    s4_schemas.MaterialEvent(
        event_type="earnings",
        date=date(2023, 6, 15),
        summary="Q2 beat",
        impact="positive",
    )
    with pytest.raises(ValidationError):
        s4_schemas.MaterialEvent(
            event_type="ufo_landing",  # not in the enum
            date=date(2023, 6, 15),
            summary="x",
            impact="positive",
        )


def test_news_report_sentiment_range_enforced(s4_schemas):
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        s4_schemas.NewsReport(
            sentiment=2.0,  # > 1
            material_events=[],
            red_flags=[],
            coverage_window_days=30,
        )


def test_industry_report_macro_tailwind_range_enforced(s4_schemas):
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        s4_schemas.IndustryReport(
            sector="Banking",
            macro_tailwind=5,  # > 3
            peer_position="leader",
            key_drivers=[],
        )


def test_debate_outcome_minimal_valid(s4_schemas):
    d = s4_schemas.DebateOutcome(
        bull_thesis="Long-term moat",
        bull_target_pct=25.0,
        bear_thesis="Margin pressure",
        bear_target_pct=-10.0,
        key_disagreement="Pricing power",
        bull_final_confidence=70,
        bear_final_confidence=55,
    )
    assert d.bull_target_pct == 25.0


def test_risk_decision_verdict_enum_enforced(s4_schemas):
    from pydantic import ValidationError

    s4_schemas.RiskDecision(
        verdict="pass",
        max_weight=None,
        reasons=["within limits"],
        hard_rule_violations=[],
    )
    with pytest.raises(ValidationError):
        s4_schemas.RiskDecision(
            verdict="approve",  # not in {pass, size_cap, veto}
            max_weight=None,
            reasons=[],
            hard_rule_violations=[],
        )


def test_pm_decision_target_weight_range_enforced(s4_schemas):
    from pydantic import ValidationError

    with pytest.raises(ValidationError):
        s4_schemas.PMDecision(
            symbol="600519.SH",
            action="buy",
            target_weight=1.5,  # > 1
            confidence=80,
            rationale="x",
            contributing_signals={"fundamental": "+"},
        )


def test_agent_schema_dict_covers_all_seven_slots(s4_schemas):
    """7 schema slots: 4 analysts + debate + risk + pm."""
    expected = {
        "fundamental",
        "technical",
        "news",
        "industry",
        "debate",
        "risk",
        "pm",
    }
    assert set(s4_schemas.AGENT_SCHEMA.keys()) == expected


# ── 2. Watchlist + as_of constants ───────────────────────────────────────────


def test_watchlist_5_matches_plan(s4):
    assert s4.WATCHLIST == WATCHLIST_5
    assert len(s4.WATCHLIST) == 5


def test_as_of_default_is_2023_06_15(s4):
    """Plan §S4 hard-codes 2023-06-15 as the historical-date pin."""
    assert s4.AS_OF_DEFAULT == date(2023, 6, 15)


# ── 3. PIT fixture generation tests ──────────────────────────────────────────


def test_make_pit_fixtures_returns_five_tickers(s4):
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    assert set(fixtures.keys()) == set(WATCHLIST_5)


def test_make_pit_fixtures_news_excludes_post_as_of(s4):
    """News with publish_date > as_of must NOT appear in the fixture.

    This is the whole point of point-in-time correctness: we cannot
    leak future information into a backtest as_of-pinned at 2023-06-15.
    """
    as_of = date(2023, 6, 15)
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=as_of)
    for sym, bundle in fixtures.items():
        for item in bundle["news"]:
            d = item["publish_date"]
            # publish_date may be date or iso string depending on serialization
            if isinstance(d, str):
                d = date.fromisoformat(d)
            assert d <= as_of, (
                f"{sym}: leaked news with publish_date={d} > as_of={as_of}"
            )


def test_make_pit_fixtures_ohlcv_dates_are_lte_as_of(s4):
    as_of = date(2023, 6, 15)
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=as_of)
    for sym, bundle in fixtures.items():
        for bar in bundle["ohlcv"]:
            d = bar["date"]
            if isinstance(d, str):
                d = date.fromisoformat(d)
            assert d <= as_of, f"{sym}: ohlcv bar at {d} > as_of"


def test_make_pit_fixtures_is_deterministic(s4):
    a = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    b = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    assert a == b


# ── 4. MockLLMClient with failure schedule ──────────────────────────────────


def test_mock_llm_returns_valid_json_by_default(s4):
    """First call (when not in default failure schedule) returns JSON that
    validates against its schema.
    """
    client = s4.MockLLMClient(failure_schedule={})  # explicitly empty
    text, usage = client.call(
        agent="fundamental",
        symbol="600519.SH",
        system="s",
        user="u",
    )
    payload = json.loads(text)
    # FundamentalReport requires: score, key_metrics, concerns, thesis, confidence
    for key in ("score", "key_metrics", "concerns", "thesis", "confidence"):
        assert key in payload


def test_mock_llm_failure_schedule_forces_invalid_json_then_valid(s4, s4_schemas):
    """With a forced failure_schedule, attempt 1 returns malformed/invalid JSON;
    attempt 2 returns valid JSON that parses against the schema.
    """
    client = s4.MockLLMClient(failure_schedule={("fundamental", "600519.SH"): 0})
    # Attempt 1 — should be invalid (either bad JSON or schema-rejection bait)
    text1, _ = client.call(
        agent="fundamental",
        symbol="600519.SH",
        system="s",
        user="u",
    )
    # Either it's not valid JSON at all, or it parses to something the schema
    # rejects. Both branches must surface as validation failures.
    is_invalid = False
    try:
        s4_schemas.FundamentalReport.model_validate_json(text1)
    except Exception:
        is_invalid = True
    assert is_invalid, f"failure_schedule should yield invalid output, got {text1!r}"

    # Attempt 2 — should be valid and pass the schema.
    text2, _ = client.call(
        agent="fundamental",
        symbol="600519.SH",
        system="s",
        user="u (retry after error)",
    )
    s4_schemas.FundamentalReport.model_validate_json(text2)


def test_mock_llm_records_attempts(s4):
    """Each call records an entry; attempt_number is included."""
    client = s4.MockLLMClient()
    client.call(agent="fundamental", symbol="600519.SH", system="s", user="u1")
    client.call(agent="fundamental", symbol="600519.SH", system="s", user="u2")
    assert len(client.record) == 2
    for entry in client.record:
        assert "attempt_number" in entry


def test_mock_llm_call_is_deterministic(s4):
    c1 = s4.MockLLMClient()
    c2 = s4.MockLLMClient()
    t1, u1 = c1.call(agent="fundamental", symbol="600519.SH", system="s", user="u")
    t2, u2 = c2.call(agent="fundamental", symbol="600519.SH", system="s", user="u")
    assert t1 == t2
    assert u1 == u2


# ── 5. Pipeline-level tests ──────────────────────────────────────────────────


def test_run_pipeline_produces_40_validations_for_5_tickers(s4):
    """Pass criterion: 5 tickers × (4 analysts + 1 debate + 1 risk + 1 pm) = 40."""
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    client = s4.MockLLMClient()
    result = s4.run_pipeline_validate(
        tickers=WATCHLIST_5,
        as_of=date(2023, 6, 15),
        llm=client,
        fixtures=fixtures,
    )
    assert result["totals"]["validations"] == 40


def test_run_pipeline_all_validations_pass(s4):
    """All 40 schema validations must end up successful (after at most 1 retry)."""
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    client = s4.MockLLMClient()
    result = s4.run_pipeline_validate(
        tickers=WATCHLIST_5,
        as_of=date(2023, 6, 15),
        llm=client,
        fixtures=fixtures,
    )
    # Every validation_log entry that's the LAST attempt for its (agent, symbol)
    # must have validated=True.
    log = result["validation_log"]
    last_attempt: dict = {}
    for entry in log:
        key = (entry["agent"], entry["symbol"])
        if key not in last_attempt or entry["attempt"] > last_attempt[key]["attempt"]:
            last_attempt[key] = entry
    for key, entry in last_attempt.items():
        assert entry["validated"] is True, (
            f"agent={entry['agent']} symbol={entry['symbol']} did not validate "
            f"on final attempt: error={entry.get('error')}"
        )


def test_run_pipeline_exercises_retry_path(s4):
    """The default failure_schedule MUST force at least one retry.

    Otherwise the retry-with-feedback code is dead and the spike doesn't
    actually validate plan §S4's "1 retry per agent" claim.
    """
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    client = s4.MockLLMClient()  # default failure_schedule
    result = s4.run_pipeline_validate(
        tickers=WATCHLIST_5,
        as_of=date(2023, 6, 15),
        llm=client,
        fixtures=fixtures,
    )
    assert result["totals"]["first_pass_failures"] >= 1, (
        "no first-pass failures — retry path is dead code"
    )
    assert result["totals"]["retries"] >= 1


def test_run_pipeline_retry_count_matches_failure_schedule(s4):
    """If we explicitly schedule N first-attempt failures, the pipeline must
    record EXACTLY N retries and N first-pass failures.
    """
    schedule = {
        ("fundamental", "600519.SH"): 0,
        ("technical", "000001.SZ"): 0,
        ("risk", "300750.SZ"): 0,
    }
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    client = s4.MockLLMClient(failure_schedule=schedule)
    result = s4.run_pipeline_validate(
        tickers=WATCHLIST_5,
        as_of=date(2023, 6, 15),
        llm=client,
        fixtures=fixtures,
    )
    assert result["totals"]["first_pass_failures"] == len(schedule)
    assert result["totals"]["retries"] == len(schedule)
    # And the final tally still hits 40/40 since each fail recovers on retry.
    assert result["totals"]["validations"] == 40


def test_run_pipeline_retry_prompt_contains_error_feedback(s4):
    """When an agent fails first time, the retry call's user prompt must
    contain the error text (the "feedback" in retry-with-feedback).
    """
    schedule = {("fundamental", "600519.SH"): 0}
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    client = s4.MockLLMClient(failure_schedule=schedule)
    s4.run_pipeline_validate(
        tickers=WATCHLIST_5,
        as_of=date(2023, 6, 15),
        llm=client,
        fixtures=fixtures,
    )
    fund_calls_for_target = [
        r for r in client.record
        if r["agent"] == "fundamental" and r["symbol"] == "600519.SH"
    ]
    assert len(fund_calls_for_target) == 2  # initial + 1 retry
    retry_user = fund_calls_for_target[1]["user"]
    # The retry prompt must reference the prior error somehow ("error" /
    # "validation" / "previous attempt"). Loose match is fine — we just need
    # to be sure the retry isn't an unconditional re-run.
    lowered = retry_user.lower()
    assert any(token in lowered for token in ("error", "invalid", "validation",
                                              "previous", "feedback", "retry"))


def test_run_pipeline_news_input_is_pit_filtered(s4):
    """News fixtures fed into the news agent must respect publish_date ≤ as_of.

    Direct test of the PIT path: assemble fixtures by hand with a leakage
    item and assert the pipeline drops it before the news agent sees it.
    """
    fixtures = s4.make_pit_fixtures(["600519.SH"], as_of=date(2023, 6, 15))
    # Inject a future-dated news item — pipeline must filter it out.
    leak_item = {
        "publish_date": date(2024, 1, 1),
        "title": "leaked future news",
        "abstract": "x",
        "category": "earnings",
    }
    fixtures["600519.SH"]["news"] = list(fixtures["600519.SH"]["news"]) + [leak_item]

    client = s4.MockLLMClient()
    s4.run_pipeline_validate(
        tickers=["600519.SH"],
        as_of=date(2023, 6, 15),
        llm=client,
        fixtures=fixtures,
    )
    # Find the news-agent's user prompt and assert "leaked future news" is NOT in it
    news_calls = [r for r in client.record if r["agent"] == "news"]
    assert len(news_calls) == 1
    assert "leaked future news" not in news_calls[0]["user"]


def test_run_pipeline_pm_emits_per_ticker_decisions(s4):
    """PM is one batched LLM call producing list[PMDecision] — count as N
    PMDecision validations (one per ticker), even though it's 1 call.
    """
    fixtures = s4.make_pit_fixtures(WATCHLIST_5, as_of=date(2023, 6, 15))
    client = s4.MockLLMClient()
    result = s4.run_pipeline_validate(
        tickers=WATCHLIST_5,
        as_of=date(2023, 6, 15),
        llm=client,
        fixtures=fixtures,
    )
    pm_decisions = result["pm_decisions"]
    assert len(pm_decisions) == 5
    syms = sorted(d["symbol"] for d in pm_decisions)
    assert syms == sorted(WATCHLIST_5)


def test_run_pipeline_empty_tickers_raises(s4):
    fixtures = {}
    client = s4.MockLLMClient()
    with pytest.raises(ValueError, match="tickers"):
        s4.run_pipeline_validate(
            tickers=[],
            as_of=date(2023, 6, 15),
            llm=client,
            fixtures=fixtures,
        )


def test_run_pipeline_future_as_of_raises(s4):
    fixtures = {}
    client = s4.MockLLMClient()
    with pytest.raises(ValueError, match="as_of|future"):
        s4.run_pipeline_validate(
            tickers=WATCHLIST_5,
            as_of=date(2099, 1, 1),
            llm=client,
            fixtures=fixtures,
        )


# ── 6. End-to-end CLI / artifact tests ───────────────────────────────────────


def test_main_mock_writes_json_with_target_schema(s4, tmp_path):
    """End-to-end: --mock run writes /tmp/spike_e2e.json with required fields."""
    out = tmp_path / "spike_e2e.json"
    rc = s4.main(["--mock", "--out", str(out)])
    assert rc == 0
    assert out.exists()
    payload = json.loads(out.read_text())
    for key in ("watchlist", "as_of", "totals", "per_ticker", "pm_decisions",
                "validation_log"):
        assert key in payload, f"output JSON missing {key!r}"
    assert payload["totals"]["validations"] == 40
    assert payload["totals"]["first_pass_failures"] >= 1


def test_main_output_is_deterministic_across_processes(tmp_path):
    """Two subprocess runs must produce byte-identical JSON (sha256 match)."""
    out1 = tmp_path / "run1.json"
    out2 = tmp_path / "run2.json"
    common_args = [sys.executable, str(SPIKE_SCRIPT), "--mock"]
    subprocess.run(common_args + ["--out", str(out1)], check=True)
    subprocess.run(common_args + ["--out", str(out2)], check=True)
    h1 = hashlib.sha256(out1.read_bytes()).hexdigest()
    h2 = hashlib.sha256(out2.read_bytes()).hexdigest()
    assert h1 == h2, f"output differs across processes: {h1} vs {h2}"


def test_live_mode_is_not_silently_executed(s4):
    with pytest.raises((NotImplementedError, SystemExit)):
        s4.main(["--live", "--out", "/tmp/should_not_exist_s4.json"])


def test_live_path_raises_before_io(s4, tmp_path):
    out = tmp_path / "should_not_exist.json"
    with pytest.raises((NotImplementedError, SystemExit)):
        s4.main(["--live", "--out", str(out)])
    assert not out.exists(), (
        f"--live wrote {out} before raising; live path must guard before any I/O"
    )
