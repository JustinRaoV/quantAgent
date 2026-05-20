"""Decision audit writer: persists each PMDecision with full provenance.

For every cycle, the orchestrator collects:

* the per-symbol analyst reports (``agent_inputs``)
* the per-symbol debate / risk / pm output (``agent_outputs``)
* every prompt's ``PROMPT_VERSION`` string
* the LLM model id used per agent slot

This module flattens all of that into rows of the ``decisions`` table —
one row per ``PMDecision``. Stage 7 reads ``prompt_version`` to replay
backtests against a stable prompt fingerprint; the JSON columns let us
forensically reconstruct any decision later.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone

import duckdb

from app.schemas.decisions import PMDecision


def write_decisions(
    conn: duckdb.DuckDBPyConnection,
    *,
    cycle_id: str,
    decisions: list[PMDecision],
    agent_inputs: dict,
    agent_outputs: dict,
    prompt_versions: dict[str, str],
    llm_models: dict[str, str],
) -> None:
    """Insert one ``decisions`` row per :class:`PMDecision` in ``decisions``.

    Args:
        conn: open DuckDB connection (caller controls lifecycle).
        cycle_id: shared id for every row produced by one orchestrator run.
        decisions: the PM's batch output for this cycle.
        agent_inputs: ``{symbol: {analyst_name: report_json}}``. Pulled
            from the converged ``PipelineState`` analyst slots.
        agent_outputs: ``{symbol: {agent_name: output_json}}`` — debate,
            risk, and the per-symbol slice of the PM output.
        prompt_versions: ``{agent_name: PROMPT_VERSION}`` — concatenated
            into a stable ``prompt_version`` string with deterministic
            ordering (alphabetical) so two runs with identical prompts
            produce byte-identical fingerprints.
        llm_models: ``{agent_name: model_id}`` — serialized as JSON.

    Side effects: writes one row per decision; no return value.
    """
    ts = datetime.now(timezone.utc)
    pv_concat = "|".join(f"{k}={v}" for k, v in sorted(prompt_versions.items()))
    models_json = json.dumps(llm_models, ensure_ascii=False)
    for d in decisions:
        conn.execute(
            """
            INSERT INTO decisions (
                decision_id, decision_ts, cycle_id, symbol,
                action, target_weight, confidence,
                agent_inputs, agent_outputs,
                rationale, human_action, executed_at,
                realized_pnl_30d, realized_pnl_90d,
                benchmark_pnl_30d, benchmark_pnl_90d,
                prompt_version, llm_models
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?)
            """,
            [
                str(uuid.uuid4()),
                ts,
                cycle_id,
                d.symbol,
                d.action,
                d.target_weight,
                d.confidence,
                json.dumps(
                    agent_inputs.get(d.symbol, {}),
                    default=str,
                    ensure_ascii=False,
                ),
                json.dumps(
                    agent_outputs.get(d.symbol, {}),
                    default=str,
                    ensure_ascii=False,
                ),
                d.rationale,
                pv_concat,
                models_json,
            ],
        )
