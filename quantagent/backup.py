"""Verified single-user transfers. Never execute a backup's schema in the recipient book."""

from __future__ import annotations

import contextlib
import os
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

from . import strategy
from .db import DB_FILE, Database, Problem, audit, now, save_setting, setting
from .ledger import validate

TABLES = (
    "accounts",
    "instruments",
    "entries",
    "marks",
    "documents",
    "tasks",
    "runs",
    "steps",
    "notes",
    "alerts",
    "log",
    "settings",
)
MAX_WEB_SIZE = 64_000_000


def _check_source(conn):
    conn.execute("PRAGMA trusted_schema=OFF")
    conn.execute("PRAGMA query_only=ON")
    if (
        conn.execute("PRAGMA application_id").fetchone()[0] != 1363234354
        or conn.execute("PRAGMA user_version").fetchone()[0] != 1
    ):
        raise Problem("请使用 QuantAgent 工作台生成的兼容备份。")


def _integrity(conn):
    if conn.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
        raise Problem("备份完整性检查失败。")
    if conn.execute("PRAGMA foreign_key_check").fetchone():
        raise Problem("备份关联完整性检查失败。")


def restore(source: Path, folder: Path):
    streamed = source == Path("-")
    if folder.exists() or (not streamed and not source.is_file()):
        raise Problem("只支持从有效备份恢复到尚不存在的新目录")
    folder.parent.mkdir(exist_ok=True, parents=True, mode=0o700)
    with tempfile.TemporaryDirectory(prefix=".restore-", dir=folder.parent) as temp:
        if streamed:
            if sys.stdin.isatty():
                raise Problem("请从文件重定向备份或使用备份文件路径。")
            source = Path(temp) / "input.sqlite3"
            with source.open("xb") as destination:
                shutil.copyfileobj(sys.stdin.buffer, destination)
        new = Path(temp) / DB_FILE
        with contextlib.closing(
            sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)
        ) as backup:
            _check_source(backup)
            _integrity(backup)
            with contextlib.closing(sqlite3.connect(new)) as target:
                backup.backup(target)
        db = Database(Path(temp))
        with db.txn() as c:
            validate(c)
        folder.mkdir(mode=0o700)
        os.replace(new, folder / DB_FILE)


def vacant(c):
    for table in TABLES:
        where = (
            " WHERE key NOT IN ('last_backup','last_backup_revision')"
            if table == "settings"
            else ""
        )
        if c.execute(f"SELECT 1 FROM {table}{where} LIMIT 1").fetchone():
            return False
    return True


def _schema(c):
    # Compare table and index definitions against the schema of the fresh local book.
    return [
        tuple(row)
        for row in c.execute("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name")
    ]


def _review(source, dest, check):
    _check_source(source)
    source.setlimit(sqlite3.SQLITE_LIMIT_ATTACHED, 0)
    source.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, MAX_WEB_SIZE)
    if _schema(source) != _schema(dest):
        raise Problem("备份结构与新账本不一致，无法直接迁移。原账本未修改。")
    _integrity(source)
    if setting(source, "practice", False):
        raise Problem("开发预览账本不能恢复为个人账本。")
    if vacant(source):
        raise Problem("备份中没有可恢复的记录。")
    validate(source)
    check(source)
    plans = strategy.strategies(source)
    return {
        "accounts": source.execute("SELECT count(*) FROM accounts").fetchone()[0],
        "entries": source.execute("SELECT count(*) FROM entries WHERE voided IS NULL").fetchone()[
            0
        ],
        "last_entry": source.execute(
            "SELECT max(day) FROM entries WHERE voided IS NULL"
        ).fetchone()[0],
        "notes": source.execute("SELECT count(*) FROM notes WHERE archived IS NULL").fetchone()[0],
        "plans": len(plans),
        "tasks": source.execute("SELECT count(*) FROM tasks WHERE archived IS NULL").fetchone()[0],
        "unfinished": source.execute(
            "SELECT count(*) FROM runs WHERE state IN ('queued','running','cancelling')"
        ).fetchone()[0],
    }


def _copy_paused(source, dest):
    dest.execute("PRAGMA defer_foreign_keys=ON")
    dest.execute("DELETE FROM settings WHERE key IN ('last_backup','last_backup_revision')")
    for table in TABLES:
        records = source.execute(f"SELECT * FROM {table} ORDER BY rowid")
        params = ",".join("?" for _ in records.description)
        dest.executemany(f"INSERT INTO {table} VALUES ({params})", records)
    dest.execute("UPDATE tasks SET enabled=0 WHERE enabled<>0")
    dest.execute("UPDATE steps SET state='interrupted', finished=? WHERE state='running'", (now(),))
    dest.execute(
        """UPDATE runs SET state='cancelled',finished=?,error='迁移时已停止，请核对后手动重试'
        WHERE state IN ('queued','running','cancelling')""",
        (now(),),
    )
    for plan in strategy.strategies(dest):
        if plan.enabled:
            key = "strategy" + strategy.suffix(plan.id)
            save_setting(dest, key, setting(dest, key) | {"enabled": False})
    dest.execute("DELETE FROM settings WHERE key IN ('last_backup','last_backup_revision')")
    audit(dest, "backup.restore", {"paused": True})
    _integrity(dest)
    validate(dest)


def transfer(db: Database, path: Path, *, commit: bool, check):
    """Re-verify the exact bytes and destination inside the receiving transaction."""
    try:
        with (
            contextlib.closing(
                sqlite3.connect(path.resolve().as_uri() + "?mode=ro&immutable=1", uri=True)
            ) as source,
            db.txn(write=commit) as dest,
        ):
            source.row_factory = sqlite3.Row
            if not vacant(dest):
                raise Problem("仅可恢复到空账本。已有记录、设置或任务时不会合并或覆盖。")
            report = _review(source, dest, check)
            if commit:
                _copy_paused(source, dest)
                check(dest)
            return report
    except Problem:
        raise
    except (
        sqlite3.Error,
        KeyError,
        TypeError,
        ValueError,
        IndexError,
        ArithmeticError,
        OverflowError,
        RecursionError,
    ) as exc:
        raise Problem("无法核验备份的格式或记录，本机账本未修改。") from exc
