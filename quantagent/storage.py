"""Per-book space accounting. Only discard recognized interrupted financial downloads."""

from __future__ import annotations

import hashlib
import re
import shutil
from pathlib import Path

from pydantic import Field

from .db import DB_FILE, Problem, dump
from .equity import financial_store, vintages
from .types import Model


class Discard(Model):
    revision: str = Field(pattern=r"^[0-9a-f]{64}$")
    confirm: bool = Field(strict=True)


GROUPS = {
    "ledger": (DB_FILE, DB_FILE + "-wal", DB_FILE + "-shm", DB_FILE + "-journal"),
    "quotes": ("market", "history", "universe"),
    "equity": ("equity",),
    "filings": (financial_store.ROOT,),
    "research": ("cycle-study", "factor-research"),
}
_BATCH = re.compile(r"batch-v\d+-\d{4}-\d\d-\d\d-(?:full|(?:deep-)?\d{4}-\d\d-\d\d)")
_PART = re.compile(r"\d{4}-\d\d-\d\d\.part")


def linked(path: Path):
    return path.is_symlink() or path.is_junction()


def size(path: Path, depth=0) -> int:
    if linked(path) or depth > 6:
        return 0
    if path.is_file():
        return path.stat().st_size
    if path.is_dir():
        return sum(size(child, depth + 1) for child in path.iterdir())
    return 0


def _progress(root: Path):
    if linked(root) or not root.is_dir():
        return
    archive = root / "indicators.part"
    if not linked(archive) and archive.is_file():
        info = archive.stat()
        if info.st_nlink == 1 and 4 <= info.st_size <= vintages.SIZE:
            with archive.open("rb") as source:
                if source.read(4) == b"PK\x03\x04":
                    yield archive, info
    for batch in sorted(root.iterdir()):
        if not _BATCH.fullmatch(batch.name) or linked(batch) or not batch.is_dir():
            continue
        for path in sorted(batch.iterdir()):
            if not _PART.fullmatch(path.name) or linked(path) or not path.is_file():
                continue
            info = path.stat()
            length = info.st_size
            if (
                info.st_nlink != 1
                or not 32 <= length < 20_000_000
                or (length - 32) % vintages.REPORT.itemsize
            ):
                continue
            with path.open("rb") as stream:
                if stream.read(32) == hashlib.file_digest(stream, "sha256").digest():
                    yield path, info


def _identity(info):
    return info.st_size, info.st_mtime_ns, info.st_ino, info.st_ctime_ns, info.st_nlink


def _pending(root):
    files = list(_progress(root))
    signature = [(str(path.relative_to(root)), _identity(s)) for path, s in files]
    revision = hashlib.sha256(dump(signature).encode()).hexdigest() if files else None
    return files, revision


def usage(folder: Path, *, syncing: bool = False):
    try:
        chunks = {key: sum(size(folder / n) for n in names) for key, names in GROUPS.items()}
        files, revision = _pending(folder / financial_store.ROOT)
        return dict(
            groups=chunks,
            total=sum(chunks.values()),
            free=shutil.disk_usage(folder).free,
            pending=sum(s.st_size for _, s in files),
            syncing=syncing,
            revision=None if syncing else revision,
        )
    except OSError:
        raise Problem("工作台资料正在变化或暂时不可读，请稍后重查。") from None


def discard(folder: Path, choice: Discard):
    # No paths or filenames from the client. Recompute the list under the same lock as a refresh.
    root = folder / financial_store.ROOT
    if not choice.confirm or not root.is_dir() or linked(root):
        raise Problem("请先核对财报下载进度。")
    try:
        with financial_store.exclusive(root):
            files, revision = _pending(root)
            if not files or revision != choice.revision:
                raise Problem("财报下载进度已变化，请刷新后重新确认。")
            for path, info in files:
                if (
                    linked(path.parent)
                    or linked(path)
                    or not path.is_file()
                    or _identity(path.stat()) != _identity(info)
                ):
                    raise Problem("文件有变化，已停止清理，请重新核对。")
            for path, _ in files:
                path.unlink()
            for parent in {p.parent for p, _ in files} - {root}:
                if not any(parent.iterdir()):
                    parent.rmdir()
            return {"removed": sum(s.st_size for _, s in files)}
    except OSError:
        raise Problem("未能完成清理，请重新核对空间占用。") from None
