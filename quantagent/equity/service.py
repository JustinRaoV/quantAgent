"""Local research boundaries and all-or-nothing refresh of the monthly market panel."""

from __future__ import annotations

import os
import re
import shutil
import tempfile
import threading
from pathlib import Path
from typing import Annotated, Literal

from pydantic import Field

from ..db import Problem, now
from ..screen_sync import Stopped, message
from ..types import Day, Model
from . import financial_store, sources
from .archive import DATA, MANIFEST, file_revision, read
from .signals import REASONS, rank
from .spec import Basket, EquityCode, Feature, Mandate

Fingerprint = Annotated[str, Field(pattern="^[0-9a-f]{64}$")]


class Replay(Model):
    study: Mandate
    fingerprint: Fingerprint


class Composition(Model):
    study: Basket
    fingerprint: Fingerprint


class Inspection(Replay):
    signal: Day
    prior: list[EquityCode] = Field(default_factory=list, max_length=250)


class Profile(Replay):
    signal: Day
    field: Feature
    direction: Literal["high", "low"] | None = None


class Evidence(Model):
    fingerprint: Fingerprint
    signal: Day
    field: Feature
    symbol: EquityCode
    max_report_days: int = Field(default=240, ge=30, le=365, strict=True)
    require_calendar: bool = Field(default=False, strict=True)


class Exposure(Model):
    fingerprint: Fingerprint
    signal: Day
    symbols: list[EquityCode] = Field(min_length=1, max_length=500)
    max_report_days: int = Field(default=240, ge=30, le=365, strict=True)
    require_calendar: bool = Field(default=False, strict=True)


def inspect(query, market):
    i = market.before_or_on(query.signal)
    if i < 0 or market.dates[i] != query.signal:
        raise Problem("所选日期不是本版交易日")
    prior = {market.lookup_at(symbol, i) for symbol in query.prior}
    _, report = rank(market, i, query.study, prior, full=True)
    return report


def current(root):
    if root.is_symlink() or (root / "current").is_symlink():
        raise Problem("历史库路径异常")
    if not (root / "current").exists():
        return None
    key = (root / "current").read_text(encoding="utf-8").strip()
    if not re.fullmatch("[0-9a-f]{64}", key):
        raise Problem("历史库索引异常")
    return key


class NoHistory(Problem):
    """An uninitialized library is expected for a new book."""


def pinned(folder, expected=None):
    root = folder / "equity"
    try:
        key = current(root)
        if key is None:
            raise NoHistory("尚无历史回测数据，请先同步")
        market = read(root / key)
        if market.fingerprint != key:
            raise Problem("本机历史版本与数据不一致，请重新同步")
        financial_store.attach(market, folder)
        if expected and expected != market.fingerprint:
            raise Problem("本机历史版本已变化，请重新运行回测")
        return market
    except Problem:
        raise
    except (KeyError, IndexError, ValueError, TypeError, OSError) as exc:
        raise Problem("本机历史库不可读，请重新同步") from exc


class Library:
    def __init__(self, folder: Path):
        self.folder = folder
        self.root = folder / "equity"
        self.guard = threading.RLock()
        self.cancelled = threading.Event()
        self.run = {"running": False}
        self.thread = None
        self.cached = None
        self.signature = None

    def market(self, expected=None):
        with self.guard:
            try:
                if self.cached is not None:
                    key = self.cached.meta["fingerprint"]
                    folder = self.root / key
                    if (
                        current(self.root) != key
                        or folder.is_symlink()
                        or self.signature != self._signature(folder)
                    ):
                        self.cached = None
            except OSError:
                self.cached = None
            if self.cached is None:
                self.cached = pinned(self.folder, expected)
                self.signature = self._signature(self.root / self.cached.meta["fingerprint"])
            if expected and self.cached.fingerprint != expected:
                raise Problem("历史数据已更新，请刷新工作台后重试")
            return self.cached

    def _signature(self, path):
        return financial_store.signature(self.folder / financial_store.ROOT), [
            file_revision(path / f) for f in (DATA, MANIFEST)
        ]

    def catalog(self):
        try:
            market = self.market()
        except Problem as exc:
            return dict(summary=None, assets=[], error=str(exc), job=self.status())
        return dict(
            summary={
                **market.summary,
                "fingerprint": market.fingerprint,
                "calendar": market.meta["dates"],
                "price_fingerprint": market.meta["fingerprint"],
                "financial": market.financial.summary if market.financial else None,
                "financial_error": market.financial_error,
            },
            assets=market.assets,
            job=self.status(),
            reasons=REASONS,
        )

    def status(self):
        with self.guard:
            return dict(self.run)

    def start(self, *, financial=False, all_periods=False):
        with self.guard:
            if self.run["running"]:
                raise Problem("历史数据已经在同步")
            self.cancelled.clear()
            self.run = dict(running=True, started=now(), phase="检查回测数据版本", progress=0)
            if financial:
                self.run.update(phase="检查历史财报与行情区间", financial=True)
            self.thread = threading.Thread(
                target=self._financial if financial else self._refresh,
                args=(all_periods,) if financial else (),
                daemon=True,
                name="monthly-market",
            )
            self.thread.start()
            return self.status()

    def stop(self):
        self.cancelled.set()
        return self.status()

    def close(self):
        self.stop()
        if self.thread:
            self.thread.join(3)

    def step(self, phase=None, progress=0):
        if self.cancelled.is_set():
            raise Stopped()
        if phase is not None:
            with self.guard:
                self.run.update(phase=phase, progress=progress)

    def _publish(self, work, finished, key):
        from .integrity import inspect_panel

        candidate = read(finished)
        if candidate.fingerprint != key:
            raise Problem("新版本校验失败")
        inspect_panel(candidate, self.step)
        with self.guard:
            self.step()
            if self.cached and candidate.dates[-1] < self.cached.dates[-1]:
                raise Problem("同步结果少于本地截止日")
            target = self.root / key
            if target.is_symlink():
                raise Problem("历史库版本路径异常")
            prior = self.cached.meta["fingerprint"] if self.cached else None
            if target.exists():
                # Repair only this exact, independently rebuilt two-file public cache.
                if not target.is_dir() or {x.name for x in target.iterdir()} != {DATA, MANIFEST}:
                    raise Problem("目标文件夹包含其他资料，未写入")
                for name in (DATA, MANIFEST):
                    os.replace(finished / name, target / name)
            else:
                finished.rename(target)
            marker = work / "marker"
            marker.write_text(key + "\n", encoding="utf-8", newline="\n")
            marker.chmod(0o600)
            marker.replace(self.root / "current")
            self.cached = financial_store.attach(candidate, self.folder)
            self.signature = self._signature(target)
            if prior and prior != key:
                stale = self.root / prior
                if (
                    not stale.is_symlink()
                    and stale.is_dir()
                    and {p.name for p in stale.iterdir()} == {DATA, MANIFEST}
                ):
                    shutil.rmtree(stale, ignore_errors=True)

    def _financial(self, all_periods):
        error = None
        phase = "历史财报已更新"
        try:
            financial_store.refresh(self.folder, self.market(), self.step, all_periods=all_periods)
            with self.guard:
                self.cached = None
        except Stopped:
            phase = "财报同步已停止，已保留进度"
        except Exception as exc:
            phase = "财报同步未完成"
            error = message(exc)
        finally:
            with self.guard:
                self.run.update(
                    running=False,
                    ended=now(),
                    phase=phase,
                    error=error,
                    progress=100
                    if not error and not self.cancelled.is_set()
                    else self.run["progress"],
                )

    def _refresh(self):
        error = None
        phase = "历史库已更新"
        try:
            from .builder import build

            if self.root.is_symlink():
                raise Problem("历史库路径异常")
            self.root.mkdir(mode=0o700, exist_ok=True, parents=True)
            try:
                previous = self.market().summary
            except Problem:
                previous = None
            with tempfile.TemporaryDirectory(dir=self.root, prefix=".import-") as tmp:
                work = Path(tmp)
                if shutil.disk_usage(work).free < 5_000_000_000:
                    raise Problem("同步需约 5 GB 临时空间，完成后保留约 0.9 GB")
                release = sources.download(work, self.step, previous)
                if release is None:
                    phase = "已是最新月度版本"
                else:
                    self.step("核对交易所上市与退市目录", 40)
                    entries = sources.listings(self.step)
                    extras = sources.supplements(self.step)
                    closes = sources.closing_prices(self.step)
                    sources.extract(work, self.step)
                    finished = work / "verified"
                    finished.mkdir(mode=0o700)
                    key = build(work, finished, entries, release, self.step, extras, closes)
                    self.step("核验完整行情", 99)
                    self._publish(work, finished, key)
        except Stopped:
            phase = "已停止，保留原版本"
        except Exception as exc:
            phase = "同步未完成"
            error = message(exc)
        finally:
            with self.guard:
                self.run.update(
                    running=False,
                    ended=now(),
                    phase=phase,
                    error=error,
                    progress=100
                    if not error and not self.cancelled.is_set()
                    else self.run["progress"],
                )
