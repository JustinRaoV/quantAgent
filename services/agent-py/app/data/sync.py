"""DuckDB connection helpers + schema migration."""
from pathlib import Path

import duckdb

DEFAULT_DB = Path(__file__).resolve().parents[4] / "data" / "quant.duckdb"


def open_db(path: Path | str | None = None) -> duckdb.DuckDBPyConnection:
    """Open (or create) a DuckDB connection at the given path.

    When ``path`` is ``None``, falls back to the repo-level ``data/quant.duckdb``.
    """
    return duckdb.connect(str(path) if path is not None else str(DEFAULT_DB))


def migrate(conn: duckdb.DuckDBPyConnection) -> None:
    """Apply the schema. Safe to run repeatedly (CREATE TABLE IF NOT EXISTS)."""
    schema = (Path(__file__).parent / "schema.sql").read_text()
    conn.execute(schema)
