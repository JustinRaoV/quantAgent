"""Tests for DuckDB schema migration."""
import duckdb

from app.data.sync import migrate


def test_migrate_creates_tables():
    conn = duckdb.connect(":memory:")
    migrate(conn)
    tables = {
        r[0]
        for r in conn.execute(
            "SELECT table_name FROM information_schema.tables"
        ).fetchall()
    }
    expected = {"daily_quotes", "financials", "news", "universe", "decisions"}
    assert expected.issubset(tables)


def test_decisions_has_benchmark_cols():
    conn = duckdb.connect(":memory:")
    migrate(conn)
    cols = {r[0] for r in conn.execute("DESCRIBE decisions").fetchall()}
    assert "benchmark_pnl_30d" in cols
    assert "benchmark_pnl_90d" in cols
    assert "prompt_version" in cols


def test_migrate_is_idempotent():
    conn = duckdb.connect(":memory:")
    migrate(conn)
    # Second call should not raise; schema uses CREATE TABLE IF NOT EXISTS.
    migrate(conn)
