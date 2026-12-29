"""Private on-disk reports shared by the CLI and the web research worker."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
from pathlib import Path

from .db import Problem, dump
from .platform_io import lock_exclusive

MAX_REPORT = 20_000_000


class TrialStore:
    def __init__(self, folder: Path):
        self.root = folder / "factor-research"

    def path(self, slot: str) -> Path:
        if slot not in ("all", "main", "custom", "checks", "allocation") or self.root.is_symlink():
            raise Problem("研究目录无效")
        target = self.root / (slot + ".report")
        if target.is_symlink() or (
            target.exists() and (not target.is_file() or target.stat().st_size > MAX_REPORT)
        ):
            raise Problem("研究结果路径异常")
        return target

    def read(self, slot):
        target = self.path(slot)
        if not target.exists():
            return None
        data = target.read_bytes()
        if len(data) < 33 or hashlib.sha256(data[32:]).digest() != data[:32]:
            raise Problem("研究结果校验失败，请重新计算")
        try:
            report = json.loads(data[32:])
            if not isinstance(report, dict):
                raise ValueError
        except (ValueError, RecursionError) as exc:
            raise Problem("研究结果格式无效，请重新计算") from exc
        return report

    def write(self, slot, result):
        target = self.path(slot)
        body = dump(result).encode()
        if len(body) + 32 > MAX_REPORT:
            raise Problem("研究结果过大，请缩小实验范围")
        self.root.mkdir(mode=0o700, exist_ok=True)
        file = tempfile.NamedTemporaryFile(dir=self.root, delete=False)
        temp = Path(file.name)
        try:
            with file as out:
                out.write(hashlib.sha256(body).digest() + body)
                out.flush()
                os.fsync(out.fileno())
            os.replace(temp, target)
        finally:
            temp.unlink(missing_ok=True)

    def exclusive(self):
        self.path("custom")
        self.root.mkdir(mode=0o700, exist_ok=True)
        name = self.root / ".lock"
        if name.is_symlink():
            raise Problem("研究锁路径异常")
        f = name.open("ab")
        try:
            lock_exclusive(f)
        except OSError:
            f.close()
            raise Problem("另一个研究任务正在运行") from None
        return f
