"""Data sync CLI: pull A-share data from akshare into local DuckDB."""
import argparse
import sys
from pathlib import Path

# Add agent-py to path so we can import app.data.
sys.path.insert(
    0, str(Path(__file__).resolve().parents[2] / "services" / "agent-py")
)
from app.data.sync import migrate, open_db  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--mode",
        required=True,
        choices=["full", "incremental", "universe", "news"],
    )
    parser.add_argument("--since", default="2019-01-01")
    parser.add_argument("--watchlist-only", action="store_true")
    args = parser.parse_args()

    conn = open_db()
    migrate(conn)

    if args.mode == "full":
        from app.data.akshare_quotes import sync_full

        sync_full(conn, since=args.since)
    elif args.mode == "incremental":
        from app.data.akshare_quotes import sync_incremental

        sync_incremental(conn)
    elif args.mode == "universe":
        from app.data.akshare_universe import sync_universe

        sync_universe(conn)
    elif args.mode == "news":
        from app.data.akshare_news import sync_news

        sync_news(conn, watchlist_only=args.watchlist_only)

    conn.close()
    print(f"sync mode={args.mode} done")


if __name__ == "__main__":
    main()
