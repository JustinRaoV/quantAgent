from datetime import date
from unittest.mock import MagicMock

import duckdb
import pytest

from app.llm.budget import BudgetExceeded, BudgetedLLMClient


def _make_inner(text="hello", cost=0.5, model="claude-haiku-4-5-20251001",
                in_tok=100, out_tok=50):
    inner = MagicMock()
    inner.call.return_value = (
        text,
        {
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "cost_cny": cost,
            "model": model,
        },
    )
    return inner


def test_call_records_cost():
    conn = duckdb.connect(":memory:")
    inner = _make_inner(cost=0.42, model="claude-haiku-4-5-20251001")
    client = BudgetedLLMClient(inner=inner, conn=conn, monthly_cap_cny=1000.0)

    text, usage = client.call(agent="fundamental", system="s", user="u")

    assert text == "hello"
    rows = conn.execute(
        "SELECT agent, model, input_tokens, output_tokens, cost_cny FROM llm_calls"
    ).fetchall()
    assert len(rows) == 1
    agent, model, in_tok, out_tok, cost_cny = rows[0]
    assert agent == "fundamental"
    assert model == "claude-haiku-4-5-20251001"
    assert in_tok == 100
    assert out_tok == 50
    assert cost_cny == pytest.approx(0.42)


def test_month_cost_sums_within_month():
    conn = duckdb.connect(":memory:")
    inner = _make_inner()
    client = BudgetedLLMClient(inner=inner, conn=conn, monthly_cap_cny=1000.0)

    first_of_month = date.today().replace(day=1).isoformat()
    # Insert two rows directly with current-month timestamps.
    conn.execute(
        "INSERT INTO llm_calls VALUES (?, 'fundamental', 'claude-haiku-4-5-20251001', 10, 5, 1.25)",
        [f"{first_of_month} 09:00:00"],
    )
    conn.execute(
        "INSERT INTO llm_calls VALUES (?, 'pm', 'claude-opus-4-7', 200, 100, 12.75)",
        [f"{first_of_month} 10:00:00"],
    )

    assert client.month_cost() == pytest.approx(14.0)


def test_budget_exceeded_blocks_call():
    conn = duckdb.connect(":memory:")
    inner = _make_inner()
    client = BudgetedLLMClient(inner=inner, conn=conn, monthly_cap_cny=10.0)

    # Pre-insert a row exceeding the cap, in the current month.
    first_of_month = date.today().replace(day=1).isoformat()
    conn.execute(
        "INSERT INTO llm_calls VALUES (?, 'pm', 'claude-opus-4-7', 0, 0, 12.0)",
        [f"{first_of_month} 09:00:00"],
    )

    with pytest.raises(BudgetExceeded):
        client.call(agent="fundamental", system="s", user="u")

    inner.call.assert_not_called()
