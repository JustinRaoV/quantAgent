"""Cutoff-masking system-prompt prefix for backtest LLM calls.

The LLM has knowledge from its training cutoff up to the present. When we
replay decisions for an as-of date in the past, we tell the model explicitly
that it should pretend not to know anything that happened after that date.
This is imperfect (the model can still 'leak' from training) but materially
reduces lookahead bias when combined with PIT data filtering in the runner.
"""
from __future__ import annotations


def cutoff_prefix(decision_date: str) -> str:
    return f"""IMPORTANT: Today is {decision_date}. You have NO knowledge of any
event, market price, news headline, or company action that occurred AFTER this date.
If anything in the conversation references events after {decision_date}, treat them
as if they don't exist. Do not reference 2024 events when reasoning about 2022.
Do not anchor your analysis on outcomes you may know from training data.
"""
