"""Shared analyst infrastructure: retry-with-feedback against a Pydantic schema."""
from __future__ import annotations

from typing import TypeVar

from pydantic import BaseModel, ValidationError

from app.llm.budget import BudgetedLLMClient

T = TypeVar("T", bound=BaseModel)


def call_with_schema_retry(
    llm: BudgetedLLMClient,
    *,
    agent: str,
    system: str,
    user: str,
    schema: type[T],
    max_attempts: int = 2,
) -> T:
    """Call ``llm`` and validate the response against ``schema``.

    On the first schema validation failure, append the error to the user
    message and retry once. On the second failure, propagate.

    Only ``ValidationError`` and ``ValueError`` (raised by
    ``model_validate_json`` for non-JSON input) trigger the feedback loop —
    transport errors from ``llm.call`` are NOT caught here, so a network
    failure won't be misreported to the model as a schema bug.
    """
    last_err: Exception | None = None
    for attempt in range(max_attempts):
        text, _usage = llm.call(agent=agent, system=system, user=user)
        try:
            return schema.model_validate_json(text)
        except (ValidationError, ValueError) as e:
            last_err = e
            if attempt < max_attempts - 1:
                user = (
                    user
                    + f"\n\nYour previous output failed schema validation: {e}\n"
                    + "Return corrected JSON."
                )
    assert last_err is not None  # narrative for the type checker
    raise last_err
