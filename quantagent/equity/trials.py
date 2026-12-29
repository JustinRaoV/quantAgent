"""Small, replaceable research cache. The application never writes a portfolio or order here."""

from __future__ import annotations

import hashlib
import json
import os
import tempfile
import threading
from typing import Literal

from pydantic import StrictBool

from ..db import Problem, dump, now
from ..platform_io import lock_exclusive
from ..screen_sync import Stopped
from ..types import Model
from .archive import file_revision
from .census import Design, scan
from .experiments import MAIN, analyze, key_for
from .service import Fingerprint
from .study_checks import compare_pairs, crosscheck, signatures

Slot = Literal["all", "main", "custom"]


class Request(Model):
    design: Design
    fingerprint: Fingerprint
    compare_controls: StrictBool = False


class AllocationRequest(Model):
    fingerprint: Fingerprint


class CycleRequest(Model):
    mode: Literal["download", "replay", "verify"]


class Reveal(Model):
    id: Fingerprint


def add_comparisons(value):
    value["pairs"] = {k: compare_pairs(rows) for k, rows in value["portfolios"].items()}
    return value


def slot_for(design):
    return "all" if design == Design() else "main" if design == MAIN else "custom"


def blind(report):
    """Keep the final interval, including annual refits and individual monthly ICs, off the wire."""
    report = {k: v for k, v in report.items() if k != "seen_ids"}
    if report["revealed"]:
        return report
    cutoff = report["design"]["holdout"]
    return dict(
        report,
        continuous=None,
        periods=[v for v in report["periods"] if v["entry"] < cutoff],
        phases={k: v for k, v in report["phases"].items() if k != "holdout"},
        portfolios={"validation": report["portfolios"]["validation"]},
        folds=[f for f in report["folds"] if f["year"] < int(cutoff[:4])],
    )


class Trials:
    def __init__(self, library):
        self.library = library
        self.root = library.folder / "factor-research"
        self.guard = threading.RLock()
        self.job = {"running": False}
        self.cancel = threading.Event()
        self.thread = None
        self.panel = None
        self.key = None
        self._meta = {}

    def status(self):
        with self.guard:
            return dict(self.job)

    def _file(self, slot):
        if slot not in ("all", "main", "custom", "checks", "allocation") or self.root.is_symlink():
            raise Problem("研究目录无效")
        target = self.root / (slot + ".report")
        if target.is_symlink() or (
            target.exists() and (not target.is_file() or target.stat().st_size > 20_000_000)
        ):
            raise Problem("研究结果路径异常")
        return target

    def _load(self, slot):
        target = self._file(slot)
        if not target.exists():
            return None
        data = target.read_bytes()
        if len(data) < 33 or hashlib.sha256(data[32:]).digest() != data[:32]:
            raise Problem("研究结果校验失败，请重新计算")
        return json.loads(data[32:])

    def _write(self, slot, result):
        target = self._file(slot)
        body = dump(result).encode()
        self.root.mkdir(mode=0o700, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=self.root, delete=False) as file:
            file.write(hashlib.sha256(body).digest() + body)
            file.flush()
            os.fsync(file.fileno())
        os.replace(file.name, target)

    def ready(self):
        try:
            return self._file("main").is_file()
        except Problem:
            return False

    def metadata(self):
        out = {}
        for key in ("all", "main", "custom"):
            try:
                target = self._file(key)
                if not target.is_file():
                    continue
                sig = file_revision(target)
                with self.guard:
                    cached = self._meta.get(key)
                    if cached and cached[0] == sig:
                        out[key] = cached[1]
                        continue
                r = self._load(key)
                if r:
                    item = dict(
                        as_of=r["as_of"],
                        id=r["id"],
                        revealed=r["revealed"],
                        attempts=r["attempts"],
                        design=r["design"],
                    )
                    out[key] = item
                    with self.guard:
                        self._meta[key] = sig, item
            except Problem:
                out[key] = dict(invalid=True)
        try:
            stamp = str(self._file("checks").stat().st_mtime_ns)
        except (OSError, Problem):
            stamp = None
        return dict(job=self.status(), cache=out, standard=Design().model_dump(), checks=stamp)

    def read(self, slot):
        if slot not in ("all", "main", "custom"):
            raise Problem("未知的研究范围")
        r = self._load(slot)
        if r is None:
            return None
        tape = self.library.market()
        if r["id"] != key_for(tape, Design(**r["design"])):
            raise Problem("行情、行业、财报或算法版本已变更，请重新计算此组结果")
        return blind(r)

    def present(self, slot):
        # Run diagnostics only on intervals which have already been released.
        value = self.read(slot)
        if not value:
            return None
        add_comparisons(value)
        if slot != "custom":
            try:
                review = self._load("checks")
            except Problem:
                review = None
            if review and review["ids"] == signatures(self.library.market(value["fingerprint"])):
                value["checks"] = review
        return value

    def preview(self, design):
        """Validate a portable experiment. Accept parameters only, never stored returns."""
        if design.model_fields_set != set(Design.model_fields):
            raise Problem("参数文件不完整，请使用本版工作台导出的实验参数")
        return dict(design=design.model_dump(), id=key_for(self.library.market(), design))

    def _exclusive(self):
        self._file("custom")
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

    def reveal(self, request):
        with self._exclusive():
            result = self._load("custom")
            if not result or result["id"] != request.id:
                raise Problem("实验已变化，请重新载入")
            tape = self.library.market(result["fingerprint"])
            if result["id"] != key_for(tape, Design(**result["design"])):
                raise Problem("实验版本已变化，请重新计算")
            if not result["revealed"]:
                result["revealed"] = True
                result["views"] += 1
                result["seen_ids"] = [*result.get("seen_ids", [])[-511:], result["id"]]
                self._write("custom", result)
        return self.read("custom")

    def compute(self, request, progress):
        with self._exclusive():
            tape = self.library.market(request.fingerprint)
            if isinstance(request, AllocationRequest):
                from ..allocation.analysis import analyze as allocations

                report = allocations(self.library, self, progress)
                progress("核对版本与资金", 99)
                report.update(as_of=now())
                self._publish(request, "allocation", report)
                return report
            design = request.design
            slot = slot_for(design)
            if request.compare_controls:
                if slot == "custom":
                    raise Problem("仅可复核预设实验")
                report = crosscheck(tape, progress)
                report["as_of"] = now()
                self._publish(request, "checks", report)
                return report
            panel_key = dump([request.fingerprint, design.panels()])
            if self.key != panel_key or self.panel is None:
                panel = scan(tape, design, progress)
                self.key, self.panel = panel_key, panel
            report = analyze(tape, design, self.panel, progress)
            progress("复核数据指纹，保存结果", 99)
            try:
                previous = self._load(slot) or {}
            except Problem:
                previous = {}
            same = previous.get("id") == report["id"]
            report.update(
                as_of=now(),
                slot=slot,
                revealed=slot != "custom"
                or bool(same and previous.get("revealed"))
                or report["id"] in previous.get("seen_ids", []),
                seen_ids=previous.get("seen_ids", []) if slot == "custom" else [],
                attempts=1 if slot != "custom" else previous.get("attempts", 0) + int(not same),
                views=previous.get("views", 0) if slot == "custom" else 0,
            )
            self._publish(request, slot, report)
            return report

    def _publish(self, request, slot, report):
        with self.guard, self.library.guard:
            if self.cancel.is_set() and self.thread is threading.current_thread():
                raise Stopped()
            self.library.market(request.fingerprint)
            self._write(slot, report)

    def step(self, label, n):
        with self.guard:
            if self.cancel.is_set():
                raise Stopped()
            self.job.update(phase=label)
            if n is None:
                self.job.pop("progress", None)
            else:
                self.job["progress"] = n

    def _run(self, request):
        outcome = {}
        try:
            if isinstance(request, CycleRequest):
                from ..allocation.cycles.study import run

                result = run(
                    self.library.folder,
                    download=request.mode == "download",
                    verify=request.mode == "verify",
                    progress=lambda phase: self.step(phase, None),
                )
                outcome.update(report_id=result["id"])
            else:
                self.compute(request, self.step)
            outcome.update(phase="研究完成", progress=100)
        except Stopped:
            outcome.update(phase="已取消", cancelled=True)
        except Problem as exc:
            outcome.update(error=str(exc))
        except Exception:
            outcome.update(error="研究未完成，请核对本机历史库和存储空间")
        finally:
            with self.guard:
                self.job.update(running=False, stopping=False, **outcome)

    def sync(self, **kwargs):
        with self.guard:
            if self.job["running"]:
                raise Problem("研究正在运行，完成后再同步历史库")
            return self.library.start(**kwargs)

    def _prepare(self, request):
        if isinstance(request, CycleRequest):
            from ..allocation.cycles.study import prerequisites

            inputs = prerequisites(self.library.folder)
            if not (inputs["funds"] or inputs["market"]):
                raise Problem("请先同步沪深回测历史库")
            if request.mode == "download" and inputs["sealed"]:
                raise Problem("公开资料已封存，请使用本地复算")
            if request.mode != "download" and not inputs["sealed"]:
                raise Problem("缺少封存资料，请先下载")
            return "cycles", {"mode": request.mode}
        if self.library.market(request.fingerprint).financial is None:
            raise Problem("请先同步历史财报")
        if isinstance(request, AllocationRequest):
            return "allocation", {"compare_controls": False}
        slot = slot_for(request.design)
        if request.compare_controls and (slot == "custom" or not self.read(slot)):
            raise Problem("先完成主板或全市场预设实验")
        return slot, {"compare_controls": request.compare_controls}

    def start(self, request: Request | AllocationRequest | CycleRequest):
        with self.guard:
            if self.job["running"] or self.library.status()["running"]:
                raise Problem("已有计算或历史同步在运行")
            slot, options = self._prepare(request)
            self.job = dict(
                running=True,
                slot=slot,
                started=now(),
                progress=0,
                phase="核对研究范围",
                **options,
            )
            self.cancel.clear()
            self.thread = threading.Thread(
                target=self._run, args=(request,), daemon=True, name="investment-research"
            )
            self.thread.start()
            return dict(self.job)

    def stop(self, *, scope: Literal["factors", "allocation", "cycles"] | None = None):
        with self.guard:
            slot = self.job.get("slot")
            owner = slot if slot in {"allocation", "cycles"} else "factors"
            if scope and self.job["running"] and scope != owner:
                raise Problem("当前为其他研究任务，请回到对应页面操作")
            if self.job["running"]:
                self.job["stopping"] = True
            self.cancel.set()
            return dict(self.job)

    def close(self):
        self.stop()
        if self.thread:
            self.thread.join(4)
