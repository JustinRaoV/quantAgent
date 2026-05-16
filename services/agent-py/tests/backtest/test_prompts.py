"""Tests for the cutoff-masking system prompt prefix."""
from __future__ import annotations

from app.backtest.prompts import cutoff_prefix


def test_cutoff_prefix_contains_decision_date():
    out = cutoff_prefix("2022-03-15")
    assert "2022-03-15" in out


def test_cutoff_prefix_warns_against_future_leakage():
    out = cutoff_prefix("2022-03-15")
    assert "NO knowledge" in out
    # The verbatim-from-plan prefix wraps "treat them\nas if they don't
    # exist" across a newline; normalize whitespace before substring match.
    normalized = " ".join(out.split())
    assert "treat them as if they don't exist" in normalized


def test_cutoff_prefix_is_pure():
    # Identical inputs should produce identical outputs (no global state).
    a = cutoff_prefix("2022-03-15")
    b = cutoff_prefix("2022-03-15")
    assert a == b
