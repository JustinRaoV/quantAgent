from datetime import date

import duckdb

from app.llm.client import LLMClient


class BudgetExceeded(Exception):
    """Raised when a call would push the current month's spend past the cap."""


class BudgetedLLMClient:
    """Wraps :class:`LLMClient` to enforce a monthly CNY spend cap.

    Each successful call is logged to a DuckDB ``llm_calls`` table; the cap is
    checked against the running sum for the current calendar month before
    delegating.
    """

    def __init__(
        self,
        inner: LLMClient,
        conn: duckdb.DuckDBPyConnection,
        monthly_cap_cny: float = 3000.0,
    ):
        self.inner = inner
        self.conn = conn
        self.cap = monthly_cap_cny
        self._ensure_table()

    def _ensure_table(self) -> None:
        self.conn.execute(
            """
            CREATE TABLE IF NOT EXISTS llm_calls (
                ts TIMESTAMP,
                agent TEXT,
                model TEXT,
                input_tokens INTEGER,
                output_tokens INTEGER,
                cost_cny DOUBLE
            )
            """
        )

    def month_cost(self) -> float:
        first = date.today().replace(day=1).isoformat()
        return self.conn.execute(
            "SELECT COALESCE(SUM(cost_cny), 0) FROM llm_calls WHERE ts >= ?",
            [first],
        ).fetchone()[0]

    def call(self, *, agent: str, system: str, user: str, **kw) -> tuple[str, dict]:
        if self.month_cost() >= self.cap:
            raise BudgetExceeded(f"monthly cap {self.cap} CNY hit")
        text, usage = self.inner.call(agent=agent, system=system, user=user, **kw)
        self.conn.execute(
            "INSERT INTO llm_calls VALUES (now(), ?, ?, ?, ?, ?)",
            [
                agent,
                usage["model"],
                usage["input_tokens"],
                usage["output_tokens"],
                usage["cost_cny"],
            ],
        )
        return text, usage
