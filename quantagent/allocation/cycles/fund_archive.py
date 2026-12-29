"""Private, immutable projection of the nine listed ETFs. No financial statement dependency."""

from __future__ import annotations

import os
import re
import tempfile
from pathlib import Path

from ...db import Problem
from ...equity import archive
from ...equity.service import current
from ...platform_io import private_directory
from ..design import SYMBOLS
from . import END
from .panel import ETF
from .parse import require

CUTOFF = END + "-30"
CODES = {SYMBOLS[role] for role in ETF.values()}


def _write(dest: Path, tape):
    """Copy exactly the existing observations, preserving column order and action dates."""
    require(
        tape.meta["dates"][0] == "2015-01-05" and CUTOFF in tape.meta["dates"],
        "需覆盖 2015-01 至 2026-11 的历史市场库",
    )
    n = tape.meta["dates"].index(CUTOFF) + 1
    cols = sorted(tape.lookup(s) for s in CODES)
    mapped = {old: j for j, old in enumerate(cols)}
    dates = tape.meta["dates"][:n]
    require(all(tape.assets[i]["kind"] == "etf" for i in cols), "品种类型")
    meta = {
        "parent": tape.fingerprint,
        "dates": dates,
        "summary": {
            "first": tape.summary["first"],
            "last": CUTOFF,
            "days": n,
            "etfs": len(cols),
            "stocks": 0,
        },
        "assets": [tape.assets[i] for i in cols],
        "actions": [
            q | {"col": mapped[q["col"]]}
            for q in tape.meta["actions"]
            if q["col"] in mapped and q["i"] < n
        ],
    }
    data = archive.matrices(dest / archive.DATA, (n, len(cols)), create=True)
    for k, x in data.items():
        x[:] = getattr(tape, k)[:n, cols]
        x.flush()
    return archive.seal(dest, meta)


def open_funds(root: Path):
    dest = root / "etf"
    if dest.is_symlink() or not dest.is_dir() or not private_directory(dest):
        raise Problem("本地九只基金快照缺失或目录权限异常")
    try:
        tape = archive.read(dest)
        require(
            set(tape.index) == CODES
            and not tape.stock_count
            and str(tape.dates[-1]) == CUTOFF
            and re.fullmatch(r"[a-f0-9]{64}", tape.meta["parent"]),
            "封存的基金清单不符",
        )
        return tape
    except Problem:
        raise
    except (
        OSError,
        ValueError,
        TypeError,
        LookupError,
        AttributeError,
        RecursionError,
        ArithmeticError,
    ) as exc:
        raise Problem("封存的基金快照损坏") from exc


def frozen_funds(folder: Path, root: Path, *, verify: bool):
    dest = root / "etf"
    if verify or os.path.lexists(dest):
        return open_funds(root)
    if os.path.lexists(root / "research.json"):
        raise Problem("已有研究缺少配套基金快照，请先恢复原始版本")
    base = folder / "equity"
    if base.is_symlink() or (base / "current").is_symlink():
        raise Problem("公开行情库不可使用链接")
    key = current(base)
    if key is None:
        raise Problem("请先同步含 2015-01 至 2026-11 的沪深回测库")
    source = archive.read(base / key)
    require(source.fingerprint == key, "原始行情校验")
    with tempfile.TemporaryDirectory(dir=root) as stage:
        target = Path(stage) / "etf"
        target.mkdir(mode=0o700)
        fingerprint = _write(target, source)
        require(open_funds(Path(stage)).fingerprint == fingerprint, "基金快照校验")
        if os.path.lexists(dest):
            raise Problem("基金快照已存在，请使用本机资料重试")
        os.rename(target, dest)
    return open_funds(root)
