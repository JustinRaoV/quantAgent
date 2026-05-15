"""Spike S3: 10-ticker mini-pipeline cost validation.

One-shot script to validate the cost assumption from the Phase 1 plan
(§4.4 "tiered LLM client", §S3): that running the pipeline's 8 LLM-calling
agents (memory deferred to §5.9) on a 10-ticker watchlist comes in within
20% of the ~¥0.12/ticker spec estimate.

Two execution paths:

* ``--mock`` (default): no LLM. Stubs all 8 LLM-calling agents — Fundamental,
  Technical, News, Industry, Bull, Bear, Risk, PM (memory deferred to §5.9) —
  with deterministic synthetic responses
  + simulated ``usage`` (input_tokens, output_tokens) consistent with
  realistic prompt sizes per tier. Writes a JSON cost summary the spike
  report can quote directly.

* ``--live``: stub. Would call the real Anthropic SDK. Disabled until the
  user explicitly authorizes unmasking — raises NotImplementedError BEFORE
  any I/O, so accidental --live can't quietly charge the API key.

Run (from plan):

    cd services/agent-py && uv run python ../../scripts/spike/s3_cost_check.py --mock

Pipeline shape (plan §5.x):

    for ticker in 10:
        fundamental, technical, news, industry  →  haiku  (×4 per ticker)
        bull, bear                               →  sonnet (×2 per ticker)
        risk                                     →  sonnet (×1 per ticker)
    pm                                           →  opus   (×1 PER CYCLE)

So a full cycle = 10 × 7 + 1 = 71 LLM calls.

COST CAVEAT
-----------
In mock mode the cost figures are SYNTHETIC — token counts are drawn from a
deterministic RNG seeded by (agent, ticker) and priced via the plan's per-tier
table. The real "per-ticker cost within 20% of ~¥0.12" pass criterion from
plan §S3 cannot be validated against synthetic numbers; that work is DEFERRED
to live unmasking + actual Anthropic billing data. What the mock run *does*
verify is the structural goal of S3: that the pipeline can be wired together
end-to-end in sequence, with proper input passing (analysts → debate → risk →
PM) and proper schema for ``usage`` / ``cost``.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np

logger = logging.getLogger("s3_cost")

# ── Constants from plan §S2/§S3/§4.4 ─────────────────────────────────────────

# 10-ticker watchlist verbatim from plan §S2.
WATCHLIST: list[str] = [
    "600519.SH",  # 贵州茅台
    "000001.SZ",  # 平安银行
    "000858.SZ",  # 五粮液
    "300750.SZ",  # 宁德时代
    "600036.SH",  # 招商银行
    "601318.SH",  # 中国平安
    "000725.SZ",  # 京东方A
    "002594.SZ",  # 比亚迪
    "600276.SH",  # 恒瑞医药
    "300059.SZ",  # 东方财富
]

# Agent → tier mapping verbatim from plan §4.4. Drift here invalidates the
# whole cost spike; the test suite locks this against the plan.
AGENT_TIER: dict[str, str] = {
    "fundamental": "haiku",
    "technical": "haiku",
    "news": "haiku",
    "industry": "haiku",
    "bull": "sonnet",
    "bear": "sonnet",
    "risk": "sonnet",
    "pm": "opus",
}

# Per-tier model IDs (as named in plan §4.4 — these match the current Anthropic
# release at spike time, will be re-confirmed in Stage 4 of Phase 1).
TIER_MODEL: dict[str, str] = {
    "haiku": "claude-haiku-4-5-20251001",
    "sonnet": "claude-sonnet-4-6",
    "opus": "claude-opus-4-7",
}

# Pricing table from plan §4.4 verbatim — USD per 1M tokens, (input, output).
# DO NOT change without updating both the plan and the test
# `test_pricing_table_matches_plan`.
PRICING_USD_PER_M: dict[str, tuple[float, float]] = {
    "haiku":  (3.0,   15.0),
    "sonnet": (15.0,  75.0),
    "opus":   (105.0, 525.0),
}

# USD → CNY conversion (plan §4.4: "rough"). Drift will be caught at live
# unmasking when we read the real billing API.
USD_TO_CNY: float = 7.2

# Realistic-mock token budgets per agent (plan task spec):
#   - analyst (haiku): in ~1500, out ~400
#   - bull/bear (sonnet): in ~2500, out ~600
#   - risk (sonnet): in ~3000, out ~300
#   - pm (opus, batched 10 tickers): in ~12000, out ~1500
#
# Each entry is (mean_in, std_in, mean_out, std_out). Std is small relative to
# mean so the deterministic RNG can wobble without leaving the realistic band.
TOKEN_BUDGET: dict[str, tuple[int, int, int, int]] = {
    "fundamental": (1500, 100, 400,  40),
    "technical":   (1500, 100, 400,  40),
    "news":        (1500, 100, 400,  40),
    "industry":    (1500, 100, 400,  40),
    "bull":        (2500, 150, 600,  60),
    "bear":        (2500, 150, 600,  60),
    "risk":        (3000, 200, 300,  30),
    "pm":          (12000, 500, 1500, 100),
}

DEFAULT_OUT = "/tmp/spike_costs.json"


# ── Determinism helpers ──────────────────────────────────────────────────────


def _stable_hash(s: str) -> int:
    """Process-stable hash of a string.

    CPython's built-in ``hash()`` is randomized per-process by default
    (``PYTHONHASHSEED=random``), which would break artifact reproducibility
    across invocations. We mirror the S1/S2 pattern: SHA-256 truncated to 32
    bits so two ``python s3_…`` runs produce byte-identical JSON output.
    """
    return int(hashlib.sha256(s.encode("utf-8")).hexdigest()[:8], 16)


# ── Cost calculation ─────────────────────────────────────────────────────────


def _cost_cny(tier: str, in_tok: int, out_tok: int) -> float:
    """Price a single LLM call in CNY using plan §4.4's table.

    Raises
    ------
    ValueError
        If ``tier`` is not one of {haiku, sonnet, opus}. Unknown tiers must
        fail loudly — silently returning 0 would hide a tier mapping bug.
    """
    if tier not in PRICING_USD_PER_M:
        raise ValueError(
            f"unknown tier {tier!r}; expected one of {sorted(PRICING_USD_PER_M)}"
        )
    pi, po = PRICING_USD_PER_M[tier]
    cost_usd = (in_tok * pi + out_tok * po) / 1_000_000.0
    return cost_usd * USD_TO_CNY


# ── MockLLMClient ────────────────────────────────────────────────────────────


class MockLLMClient:
    """Drop-in mock for the future ``LLMClient`` from plan §4.4.

    Same call signature ``call(agent, system, user, max_tokens=…, temperature=…)
    -> (text, usage)``. The ``text`` payload is a deterministic JSON-stringified
    dict (so downstream agents that try to parse can still chain). The ``usage``
    dict carries simulated input/output token counts drawn from a per-agent
    realistic range (TOKEN_BUDGET) and the resulting CNY cost from the pricing
    table.

    Determinism: the per-call RNG is seeded by SHA-256 of ``(agent, user)``,
    so the same agent + same user prompt produces the same usage record across
    processes. This means the spike's JSON artifact has a stable shasum.
    """

    def __init__(self) -> None:
        # Each entry: {"agent", "model", "input_tokens", "output_tokens",
        #              "cost_cny", "user", "system"}
        # Storing user/system lets tests assert that bull/bear/risk/pm received
        # the right context (plan §5.6/§5.7/§5.8).
        self.record: list[dict[str, Any]] = []

    def call(
        self,
        *,
        agent: str,
        system: str,
        user: str,
        max_tokens: int = 1024,
        temperature: float = 0.3,
    ) -> tuple[str, dict[str, Any]]:
        if agent not in AGENT_TIER:
            raise ValueError(
                f"unknown agent {agent!r}; expected one of {sorted(AGENT_TIER)}"
            )
        tier = AGENT_TIER[agent]
        model = TIER_MODEL[tier]

        # Deterministic per-call RNG seeded by (agent, user). Putting the
        # symbol/cycle key into the user prompt is how the pipeline disambiguates
        # calls — see _build_*_user() helpers below.
        seed = _stable_hash(f"s3::{agent}::{user}") % (2**31 - 1)
        rng = np.random.default_rng(seed)

        mean_in, std_in, mean_out, std_out = TOKEN_BUDGET[agent]
        # Clamp to a reasonable floor (>=1) so cost is never zero.
        in_tok = max(1, int(rng.normal(loc=mean_in, scale=std_in)))
        out_tok = max(1, int(rng.normal(loc=mean_out, scale=std_out)))

        cost = _cost_cny(tier, in_tok, out_tok)

        # Mock text: a small JSON dict keyed by (agent, hash of user). Real
        # agents in Stage 5 will validate against Pydantic schemas; the spike
        # only needs JSON-loadability so the dispatcher can chain (e.g. risk
        # consumes bull+bear's text without choking).
        text = json.dumps(
            {
                "agent": agent,
                "stub_id": f"{agent}-{_stable_hash(user):08x}",
                "score": int(rng.integers(50, 100)),
                "thesis": f"<mock {agent} thesis for prompt hash {_stable_hash(user):08x}>",
                "confidence": int(rng.integers(50, 95)),
            },
            ensure_ascii=False,
            sort_keys=True,
        )

        usage = {
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "cost_cny": cost,
            "model": model,
        }
        self.record.append(
            {
                "agent": agent,
                "model": model,
                "input_tokens": in_tok,
                "output_tokens": out_tok,
                "cost_cny": cost,
                "user": user,
                "system": system,
            }
        )
        return text, usage


# ── Prompt builders ──────────────────────────────────────────────────────────
#
# Each builder produces a USER-side prompt for one agent. The prompt is
# deliberately simple — its job is two-fold:
#
#   1. Anchor the deterministic mock RNG on the right input set (so two runs
#      of the spike produce identical JSON).
#   2. Carry the upstream artifacts forward so the test suite can assert
#      "bull saw the four analyst reports", "risk saw bull+bear", "pm saw all
#      tickers". This mirrors the real Stage-5 wiring without yet pulling in
#      Pydantic schemas (S4's job).


def _build_analyst_user(agent: str, ticker: str) -> str:
    return (
        f"[{agent} analyst] Analyze ticker {ticker}.\n"
        f"Inputs: point-in-time financials/technicals/news/industry data for {ticker}.\n"
        f"Output the structured JSON report."
    )


def _build_bull_user(ticker: str, analyst_reports: dict[str, str]) -> str:
    # Embed the four analyst report texts. The agent name strings ("fundamental",
    # "technical", "news", "industry") MUST appear in the user prompt so the
    # `test_run_pipeline_passes_analyst_outputs_into_debate` test can verify the
    # bull saw all four upstream reports.
    pieces = [f"[bull analyst] Build a long thesis for {ticker}."]
    for name in ("fundamental", "technical", "news", "industry"):
        pieces.append(f"<{name}_report>{analyst_reports[name]}</{name}_report>")
    return "\n".join(pieces)


def _build_bear_user(
    ticker: str, analyst_reports: dict[str, str], bull_text: str
) -> str:
    pieces = [f"[bear analyst] Rebut the bull case for {ticker}."]
    for name in ("fundamental", "technical", "news", "industry"):
        pieces.append(f"<{name}_report>{analyst_reports[name]}</{name}_report>")
    pieces.append(f"<bull_thesis>{bull_text}</bull_thesis>")
    return "\n".join(pieces)


def _build_risk_user(ticker: str, bull_text: str, bear_text: str) -> str:
    return (
        f"[risk officer] Adjudicate {ticker}.\n"
        f"<bull_thesis>{bull_text}</bull_thesis>\n"
        f"<bear_rebuttal>{bear_text}</bear_rebuttal>\n"
        f"Output sizing + risk decision."
    )


def _build_pm_user(per_ticker: dict[str, dict[str, str]], cycle_id: str) -> str:
    # PM is the batched call — its prompt carries the entire artifact bundle for
    # every ticker, which is why its tier is Opus (~12k input tokens). Including
    # each ticker name in the prompt is REQUIRED so test_run_pipeline_pm_sees_all_tickers
    # passes.
    lines = [f"[portfolio manager] cycle={cycle_id}"]
    for ticker in sorted(per_ticker.keys()):
        bundle = per_ticker[ticker]
        lines.append(f"=== {ticker} ===")
        for key in ("fundamental", "technical", "news", "industry",
                    "bull", "bear", "risk"):
            lines.append(f"<{key}>{bundle[key]}</{key}>")
    lines.append("Output target weights for the cycle.")
    return "\n".join(lines)


# ── Pipeline runner ──────────────────────────────────────────────────────────


def run_pipeline(
    tickers: list[str],
    llm: MockLLMClient,
    cycle_id: str = "spike-cycle-1",
) -> dict[str, Any]:
    """Run the sequential pipeline (8 LLM-calling agents; memory deferred to §5.9) over `tickers`.

    Sequence per ticker:
        fundamental, technical, news, industry → bull → bear → risk
    Then a SINGLE PM call sees all tickers' bundles (per plan §5.8).

    Returns a JSON-serializable dict:
        {
            "cycle_id": str,
            "tickers": [...],
            "per_ticker": {ticker: {agent: text}},
            "pm_decisions": [...],            # parsed PM output
            "per_agent": {agent: {calls, input_tokens, output_tokens, cost_cny}},
            "totals":   {calls, input_tokens, output_tokens, cost_cny},
        }
    """
    if not tickers:
        raise ValueError("tickers list must be non-empty")

    per_ticker: dict[str, dict[str, str]] = {}

    for ticker in tickers:
        bundle: dict[str, str] = {}

        # Phase 1: 4 analysts (haiku) — order is fixed for determinism.
        for analyst in ("fundamental", "technical", "news", "industry"):
            text, _ = llm.call(
                agent=analyst,
                system=f"You are the {analyst} analyst.",
                user=_build_analyst_user(analyst, ticker),
            )
            bundle[analyst] = text

        # Phase 2: bull → bear (sonnet, sequential — bear sees bull's thesis).
        bull_text, _ = llm.call(
            agent="bull",
            system="You are the bull-case analyst.",
            user=_build_bull_user(ticker, bundle),
        )
        bundle["bull"] = bull_text

        bear_text, _ = llm.call(
            agent="bear",
            system="You are the bear-case analyst.",
            user=_build_bear_user(ticker, bundle, bull_text),
        )
        bundle["bear"] = bear_text

        # Phase 3: risk officer (sonnet) — adjudicates bull vs bear.
        risk_text, _ = llm.call(
            agent="risk",
            system="You are the risk officer.",
            user=_build_risk_user(ticker, bull_text, bear_text),
        )
        bundle["risk"] = risk_text

        per_ticker[ticker] = bundle

    # Phase 4: portfolio manager (opus) — ONE call for the whole cycle.
    pm_text, _ = llm.call(
        agent="pm",
        system="You are the portfolio manager.",
        user=_build_pm_user(per_ticker, cycle_id),
    )

    # In the spike we don't yet enforce Pydantic schemas (S4's job). The PM's
    # text is JSON; expose it as a single-element decision list so the artifact
    # shape matches what Stage 5/6 will produce.
    try:
        pm_payload = json.loads(pm_text)
    except json.JSONDecodeError:
        pm_payload = {"raw": pm_text}
    pm_decisions: list[Any] = [pm_payload]

    # Aggregate per-agent + total stats from the LLM record.
    per_agent: dict[str, dict[str, Any]] = {agent: {
        "calls": 0,
        "input_tokens": 0,
        "output_tokens": 0,
        "cost_cny": 0.0,
    } for agent in AGENT_TIER}

    for entry in llm.record:
        a = entry["agent"]
        per_agent[a]["calls"] += 1
        per_agent[a]["input_tokens"] += entry["input_tokens"]
        per_agent[a]["output_tokens"] += entry["output_tokens"]
        per_agent[a]["cost_cny"] += entry["cost_cny"]

    totals = {
        "calls": sum(v["calls"] for v in per_agent.values()),
        "input_tokens": sum(v["input_tokens"] for v in per_agent.values()),
        "output_tokens": sum(v["output_tokens"] for v in per_agent.values()),
        "cost_cny": sum(v["cost_cny"] for v in per_agent.values()),
    }

    return {
        "cycle_id": cycle_id,
        "tickers": list(tickers),
        "per_ticker": per_ticker,
        "pm_decisions": pm_decisions,
        "per_agent": per_agent,
        "totals": totals,
    }


# ── Output / reporting ───────────────────────────────────────────────────────


def write_json(result: dict[str, Any], out: Path) -> None:
    """Persist the full cost summary as a single JSON artifact.

    sort_keys + indent so two runs of the script hash identically (same
    invariant S1/S2 enforce). The artifact carries:
      - watchlist (so the report has provenance)
      - cycle_id, totals, per_agent, per_ticker, pm_decisions (the cost data)
    """
    out.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema_version": "s3-mock-v1",
        "watchlist": list(WATCHLIST),
        **result,
    }
    out.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True),
        encoding="utf-8",
    )


def format_summary(result: dict[str, Any]) -> str:
    """Render per-agent + totals as a stdout-friendly table."""
    lines = [
        "agent          tier      calls   in_tok   out_tok   cost_cny",
        "-------------  --------  -----   ------   -------   --------",
    ]
    for agent in (
        "fundamental", "technical", "news", "industry",
        "bull", "bear", "risk", "pm",
    ):
        v = result["per_agent"][agent]
        tier = AGENT_TIER[agent]
        lines.append(
            f"{agent:<13}  {tier:<8}  {v['calls']:>5}   "
            f"{v['input_tokens']:>6}   {v['output_tokens']:>7}   "
            f"{v['cost_cny']:>8.4f}"
        )
    t = result["totals"]
    n_tickers = len(result["tickers"])
    per_ticker_cost = t["cost_cny"] / n_tickers if n_tickers else 0.0
    lines.append("")
    lines.append(
        f"TOTAL          —         {t['calls']:>5}   "
        f"{t['input_tokens']:>6}   {t['output_tokens']:>7}   "
        f"{t['cost_cny']:>8.4f}"
    )
    lines.append(f"per-ticker (cycle/{n_tickers}): ¥{per_ticker_cost:.4f}")
    lines.append("plan §S3 target ~¥0.12/ticker → DEFERRED (synthetic mock)")
    return "\n".join(lines)


# ── Live path (stubbed) ──────────────────────────────────────────────────────


def run_pipeline_live(tickers: list[str]) -> dict[str, Any]:  # pragma: no cover
    """Live-mode entrypoint. Disabled until the user authorizes unmasking.

    Raises BEFORE any I/O — we don't want a misclick to charge the API key
    or write a file the live path didn't actually populate.
    """
    raise NotImplementedError(
        "live path requires user authorization before unmasking — wire in "
        "anthropic.Anthropic() here, replace MockLLMClient with a real one, "
        "then pass --i-have-authorized-live to actually run."
    )


# ── CLI ──────────────────────────────────────────────────────────────────────


def _build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="s3_cost_check",
        description=(
            "Spike S3: 10-ticker mini-pipeline cost validation (mock-mode default)"
        ),
    )
    mode = p.add_mutually_exclusive_group()
    mode.add_argument(
        "--mock",
        dest="mode",
        action="store_const",
        const="mock",
        help="Use synthetic LLM stubs with simulated usage/cost (default)",
    )
    mode.add_argument(
        "--live",
        dest="mode",
        action="store_const",
        const="live",
        help="Hit real Anthropic SDK (disabled in this spike)",
    )
    p.set_defaults(mode="mock")

    p.add_argument(
        "--out",
        type=str,
        default=DEFAULT_OUT,
        help=f"Output JSON path (default: {DEFAULT_OUT})",
    )
    p.add_argument(
        "--cycle-id",
        type=str,
        default="spike-cycle-1",
        help="Cycle identifier for this run (default: spike-cycle-1)",
    )
    return p


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(name)s %(levelname)s %(message)s",
    )
    args = _build_arg_parser().parse_args(argv)
    out_path = Path(args.out)

    if args.mode == "live":
        # Hard guardrail: raise BEFORE touching disk so a misclicked --live
        # leaves no half-populated artifact behind.
        run_pipeline_live(WATCHLIST)
        return 1

    # ── Mock path ──
    logger.info(
        "mock mode: tickers=%d cycle_id=%s out=%s",
        len(WATCHLIST), args.cycle_id, out_path,
    )
    t0 = time.monotonic()
    client = MockLLMClient()
    result = run_pipeline(WATCHLIST, client, cycle_id=args.cycle_id)
    write_json(result, out_path)
    wall = time.monotonic() - t0

    logger.info(
        "wrote %s calls=%d cost_cny=%.4f wall_time=%.3fs",
        out_path,
        result["totals"]["calls"],
        result["totals"]["cost_cny"],
        wall,
    )
    print(format_summary(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
