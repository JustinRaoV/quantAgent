"""CLI: ``python -m app.backtest --start ... --end ... --freq ...``.

Loads ANTHROPIC_API_KEY from the env, opens the local DuckDB, and runs
``BacktestRun.run_window`` over the requested date range. Decisions are
persisted via the same audit writer the live pipeline uses.

NOTE: this is the entry point for an actual backtest. It will spend money
on real LLM calls and requires a populated DuckDB. Do NOT run from CI.
"""
from __future__ import annotations

import argparse
import os
from datetime import date

from app.backtest.runner import BacktestRun
from app.data.sync import open_db
from app.llm.budget import BudgetedLLMClient
from app.llm.client import LLMClient


def _parse_date(s: str) -> date:
    return date.fromisoformat(s)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--start", type=_parse_date, required=True)
    p.add_argument("--end", type=_parse_date, required=True)
    p.add_argument("--freq", default="monthly", choices=["monthly", "weekly"])
    p.add_argument(
        "--cutoff",
        type=_parse_date,
        default=date(2024, 4, 1),
        help="Anthropic training cutoff (informational; runner enforces buffer)",
    )
    p.add_argument(
        "--monthly-cap-cny",
        type=float,
        default=float(os.getenv("LLM_BUDGET_CNY", "1000")),
        help="LLM monthly spend cap; matches BudgetedLLMClient default",
    )
    args = p.parse_args()

    conn = open_db()
    inner = LLMClient()  # reads ANTHROPIC_API_KEY from env
    llm = BudgetedLLMClient(inner, conn, monthly_cap_cny=args.monthly_cap_cny)
    run = BacktestRun(conn=conn, llm=llm, llm_cutoff_date=args.cutoff)

    cycles = run.run_window(args.start, args.end, freq=args.freq)
    print(f"Backtest complete: {len(cycles)} cycles")
    for d, decisions in cycles.items():
        print(f"  {d}: {len(decisions)} decisions")


if __name__ == "__main__":
    main()
