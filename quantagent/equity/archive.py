"""Immutable, memory-mapped market vintages. Preserve four-decimal ex-rights suspension marks."""

from __future__ import annotations

import hashlib
import json
import re
import stat
from bisect import bisect_left, bisect_right
from collections import defaultdict
from datetime import date
from pathlib import Path
from time import time_ns

import numpy as np

from ..db import Problem, dump

# Day-major columns keep cross-sectional lookbacks contiguous. Only traded prices can fill.
LAYOUT = {
    "flags": "u1",
    "change": "<f8",
    "amount": "<f4",
    "trailing": "<f4",
    "opening": "<i4",
    "close": "<i4",
    "upper": "<i4",
    "lower": "<i4",
    "volume": "<i8",
}
VERSION = 3
PRICE_SCALE = 10_000
LISTED, TRADED, ST, UNCERTAIN, NO_PRINT = 1, 2, 4, 8, 16
FIRST = "2016-01-04"
MANIFEST = "manifest.json"
DATA = "panel.bin"


def file_revision(path: Path):
    """A cache hint only. Full checksums are still required on load."""
    s = path.lstat()
    identity = (s.st_dev, s.st_ino, s.st_size, s.st_mtime_ns, s.st_ctime_ns)
    # The kernel can assign the same mtime *and* ctime to multiple writes in
    # one tick. Small fresh files are cheap to identify by content. Don't
    # reuse a large mapped panel until its timestamp is outside that window.
    if stat.S_ISREG(s.st_mode) and time_ns() - s.st_ctime_ns < 1_000_000_000:
        return (*identity, digest(path) if s.st_size <= 2_000_000 else object())
    return identity


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def matrices(path: Path | None, shape, *, create=False):
    size = int(np.prod(shape)) * sum(np.dtype(d).itemsize for d in LAYOUT.values())
    if path:
        if create:
            with path.open("xb") as f:
                f.truncate(size)
            path.chmod(0o600)
        if path.is_symlink() or path.stat().st_size != size:
            raise Problem("历史行情长度异常，请重新同步")
    columns = {}
    offset = 0
    for name, dtype in LAYOUT.items():
        col = (
            np.memmap(path, mode="r+" if create else "r", offset=offset, shape=shape, dtype=dtype)
            if path
            else np.zeros(shape, dtype)
        )
        offset += col.nbytes
        columns[name] = col
    return columns


class Market:
    """The selector sees the tape through a signal cutoff. No membership is inferred from price tails."""

    def __init__(self, meta, columns):
        self.meta = meta
        self.financial = None
        self.financial_error = None
        self.dates = [date.fromisoformat(s) for s in meta["dates"]]
        self.assets = meta["assets"]
        self.summary = meta["summary"]
        self.fingerprint = meta["fingerprint"]
        if len(self.dates) != len(set(self.dates)) or self.dates != sorted(self.dates):
            raise Problem("交易日历有重复或乱序")
        for name in LAYOUT:
            setattr(self, name, columns[name])
        self.index = {a["symbol"]: i for i, a in enumerate(self.assets)}
        if len(self.index) != len(self.assets):
            raise Problem("历史证券库有重复代码")
        self.stock_count = sum(a["kind"] == "stock" for a in self.assets)
        self.listing = np.array(
            [
                bisect_left(self.dates, date.fromisoformat(a["listed"])) - a.get("before", 0)
                for a in self.assets
            ],
            dtype=np.int32,
        )
        self.boards = np.array([a["board"] for a in self.assets[: self.stock_count]])
        self.numbers = np.array([int(a["symbol"][:6]) for a in self.assets[: self.stock_count]])
        self.actions = defaultdict(dict)
        for item in meta["actions"]:
            self.actions[item["i"]][item["col"]] = item
        self.exits = defaultdict(list)
        self.aliases = {}
        for j, a in enumerate(self.assets):
            if a.get("exit"):
                self.exits[bisect_left(self.dates, date.fromisoformat(a["exit"]))].append(j)
            if alias := a.get("previous"):
                self.aliases[j] = (
                    bisect_left(self.dates, date.fromisoformat(alias["until"])),
                    alias["symbol"],
                )

    def code(self, j, i):
        if j in self.aliases:
            stop, old = self.aliases[j]
            if i < stop:
                return old
        return self.assets[j]["symbol"]

    def before_or_on(self, day):
        return bisect_right(self.dates, day) - 1

    def lookup(self, symbol):
        if symbol not in self.index:
            raise Problem(f"{symbol} 不在本版历史库。请检查上市日、市场和数据版本")
        return self.index[symbol]

    def lookup_at(self, symbol, i):
        for j, (stop, previous) in self.aliases.items():
            if symbol == previous and i < stop:
                return j
        j = self.lookup(symbol)
        if self.code(j, i) != symbol:
            raise Problem(f"{symbol} 不是当期有效代码")
        return j

    def fixed_at(self, symbol, i):
        """A fixed holding follows a mandatory successor only once its shares can trade."""
        j = self.lookup(symbol)
        for _ in range(16):
            item = self.assets[j].get("conversion")
            if not item or item["available"] > self.meta["dates"][i]:
                return j
            j = self.lookup(item["successor"])
        raise Problem("换股关系存在循环")

    def interval(self, mandate):
        if mandate.start.isoformat() < self.summary["first"] or mandate.end > self.dates[-1]:
            raise Problem(
                f"本版可回测 {self.summary['first']} 至 {self.dates[-1]}，请调整区间或更新月度数据"
            )
        start = bisect_left(self.dates, mandate.start)
        end = bisect_right(self.dates, mandate.end) - 1
        if end <= start or start == 0:
            raise Problem("至少需要两个交易日和一个信号日")
        return start, end


def seal(folder, meta):
    meta["version"] = VERSION
    meta["checksum"] = digest(folder / DATA)
    meta["fingerprint"] = hashlib.sha256(dump(meta).encode()).hexdigest()
    (folder / MANIFEST).write_text(dump(meta), encoding="utf-8", newline="\n")
    (folder / MANIFEST).chmod(0o600)
    return meta["fingerprint"]


def read(folder) -> Market:
    folder = Path(folder)
    file = folder / MANIFEST
    if folder.is_symlink() or file.is_symlink() or file.stat().st_size > 64_000_000:
        raise Problem("回测数据目录异常")
    meta = json.loads(file.read_text(encoding="utf-8"))
    key = meta.pop("fingerprint")
    if (
        meta.get("version") != VERSION
        or hashlib.sha256(dump(meta).encode()).hexdigest() != key
        or not re.fullmatch("[a-f0-9]{64}", key)
    ):
        raise Problem("历史库清单校验失败，请重新同步")
    meta["fingerprint"] = key
    shape = len(meta["dates"]), len(meta["assets"])
    if not (2 <= shape[0] <= 20000 and 1 <= shape[1] <= 30000):
        raise Problem("历史库维度异常")
    columns = matrices(folder / DATA, shape)
    if digest(folder / DATA) != meta["checksum"]:
        raise Problem("历史行情校验未通过，请重新同步")
    return Market(meta, columns)
