"""SQLite persistence. One short transaction per change or coherent read snapshot."""

from __future__ import annotations

import json
import os
import sqlite3
import sys
from contextlib import closing, contextmanager
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

TZ = ZoneInfo("Asia/Shanghai")
DB_FILE = "invest.sqlite3"


class Problem(ValueError):
    """Safe to show in the client."""


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def today() -> date:
    return datetime.now(TZ).date()


def home() -> Path:
    override = os.environ.get("QUANTAGENT_HOME")
    if override:
        return Path(override).expanduser().resolve()
    if sys.platform == "darwin":
        return Path.home() / "Library/Application Support/QuantAgent"
    if sys.platform == "win32":
        return Path(os.getenv("LOCALAPPDATA", Path.home() / "AppData/Local")) / "QuantAgent"
    return Path(os.getenv("XDG_DATA_HOME", Path.home() / ".local/share")) / "quantagent"


def encode(value):
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, date | datetime):
        return value.isoformat()
    raise TypeError(type(value).__name__)


def dump(data) -> str:
    return json.dumps(
        data,
        ensure_ascii=False,
        sort_keys=True,
        default=encode,
        allow_nan=False,
        separators=(",", ":"),
    )


def rows(c, sql, params=()) -> list[dict]:
    return [dict(r) for r in c.execute(sql, params)]


def single(c, sql, params=(), msg="找不到这条记录") -> dict:
    r = c.execute(sql, params).fetchone()
    if r is None:
        raise Problem(msg)
    return dict(r)


def setting(c, key, default=None):
    r = c.execute("SELECT value FROM settings WHERE key=?", (key,)).fetchone()
    return json.loads(r[0]) if r else default


def save_setting(c, key, value):
    c.execute(
        "INSERT INTO settings VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, dump(value)),
    )


def audit(c, action, detail):
    c.execute("INSERT INTO log(ts,action,detail) VALUES(?,?,?)", (now(), action, dump(detail)))


class Database:
    def __init__(self, folder: Path):
        self.folder = folder
        self.path = folder / DB_FILE
        folder.mkdir(exist_ok=True, parents=True, mode=0o700)
        if self.path.is_symlink():
            raise Problem("账本不能是符号链接")
        with closing(self.connect()) as c:
            os.chmod(self.path, 0o600)
            version = c.execute("PRAGMA user_version").fetchone()[0]
            if version > 1:
                raise Problem("此账本由更新的版本创建，请先升级程序。")
            if version == 0:
                if c.execute("SELECT 1 FROM sqlite_schema WHERE type='table'").fetchone():
                    raise Problem("检测到未知数据库，已停止初始化。")
                c.executescript(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))
            if c.execute("PRAGMA application_id").fetchone()[0] != 1363234354:
                raise Problem("此文件不是 QuantAgent 账本")
            if c.execute("PRAGMA quick_check").fetchone()[0] != "ok":
                raise Problem("账本完整性检查失败，请恢复备份。")

    def connect(self):
        c = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        c.row_factory = sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        c.execute("PRAGMA trusted_schema=OFF")
        c.execute("PRAGMA synchronous=FULL")
        return c

    @contextmanager
    def txn(self, *, write=False, preview=False):
        with closing(self.connect()) as c, c:
            if not write:
                c.execute("PRAGMA query_only=ON")
            c.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield c
            if preview:
                c.rollback()

    def backup(self, path: Path) -> int:
        """Return the last audited revision included in a consistent, exclusive snapshot."""
        path.parent.mkdir(exist_ok=True, parents=True, mode=0o700)
        try:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError as exc:
            raise Problem("备份已存在，请换一个文件名") from exc
        os.close(fd)
        try:
            with closing(self.connect()) as source, closing(sqlite3.connect(path)) as target:
                source.backup(target)
                if target.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                    raise Problem("备份完整性检查失败")
                return target.execute("SELECT IFNULL(MAX(id),0) FROM log").fetchone()[0]
        except Exception:
            path.unlink(missing_ok=True)
            raise
