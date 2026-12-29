"""A single owned worker, plus a small clock thread so inference never blocks scheduling."""

from __future__ import annotations

import logging
import threading
from datetime import UTC, datetime, timedelta

from .agent import Cancelled, Session
from .db import Problem, dump, now, single, today
from .history import History
from .jobs import alert, claim, close_alert, queue_due, reconcile, recover
from .market import PublicData
from .markets import MarketBook
from .model import LocalModel

log = logging.getLogger("quantagent.worker")


class Worker:
    def __init__(self, db, model=None, provider=None):
        self.db = db
        self.model = model or LocalModel()
        self.provider = provider or PublicData()
        self.market = MarketBook(self.provider, History(db.folder))
        self.stop = threading.Event()
        self.wakeup = threading.Event()
        self.worker = threading.Thread(target=self._loop, name="research-worker", daemon=True)
        self.clock = threading.Thread(target=self._schedule, name="task-clock", daemon=True)
        self.checked = None
        self.last_error = None
        self.last_tick = None

    def start(self):
        with self.db.txn(write=True) as c:
            recover(c)
        self.tick()
        self.worker.start()
        self.clock.start()

    def close(self):
        self.stop.set()
        self.wakeup.set()
        if self.clock.is_alive():
            self.clock.join(5)
        if self.worker.is_alive():
            self.worker.join(5)
        self.model.close()
        if self.worker.is_alive():
            self.worker.join(12)

    def tick(self):
        clock = datetime.now(UTC)
        checked_for = today()
        with self.db.txn(write=True) as c:
            if self.checked != checked_for:
                reconcile(c)
            added = queue_due(c, clock)
        # If reconciliation spans midnight, leave the new day for the next tick.
        self.checked = checked_for
        self.last_tick = now()
        self.last_error = None
        if added:
            self.wakeup.set()

    def _schedule(self):
        while not self.stop.wait(15):
            try:
                self.tick()
            except Exception as exc:
                self.last_error = type(exc).__name__
                log.error("Schedule check deferred (%s)", self.last_error)

    def _loop(self):
        while not self.stop.is_set():
            try:
                if self.once():
                    continue
            except Exception as exc:
                log.error("Queue consumer error (%s)", type(exc).__name__)
                try:
                    with self.db.txn(write=True) as c:
                        recover(c)
                except Exception:
                    log.error("Queue unavailable")
            self.wakeup.wait(2)
            self.wakeup.clear()

    def once(self):
        with self.db.txn(write=True) as c:
            job = claim(c)
        if not job:
            return False
        try:
            session = Session(self.db, job, self.model, self.provider, self.stop, self.market)
            report = session.execute()
            with self.db.txn(write=True) as c:
                state = single(c, "SELECT state FROM runs WHERE id=?", (job["id"],))["state"]
                if state == "cancelling":
                    raise Cancelled()
                if (
                    session.transient
                    and (job["task_id"] or (job["slot"] or "").startswith("plan-quotes/"))
                    and job["attempts"] < 3
                    and not self.stop.is_set()
                ):
                    due = (datetime.now(UTC) + timedelta(seconds=30 * job["attempts"])).isoformat(
                        timespec="seconds"
                    )
                    c.execute(
                        "UPDATE runs SET state='queued',ready=?,error=? WHERE id=?",
                        (due, "数据源未就绪，将自动重试", job["id"]),
                    )
                else:
                    status = "partial" if report["warnings"] else "done"
                    c.execute(
                        """UPDATE runs SET state=?,engine=?,report=?,finished=? WHERE id=?""",
                        (status, report["engine"], dump(report), now(), job["id"]),
                    )
                    if key := job["task_id"]:
                        title = single(c, "SELECT title FROM tasks WHERE id=?", (key,))["title"]
                        if status == "partial":
                            alert(
                                c,
                                f"failure:{key}",
                                title + " · 资料不完整",
                                report["warnings"][0],
                                "watch",
                                job["id"],
                            )
                        else:
                            close_alert(c, f"failure:{key}")
                        if session.request.premium_limit is not None:
                            if report.get("triggered"):
                                alert(
                                    c, f"task:{key}", title, report["triggered"], "watch", job["id"]
                                )
                            elif status == "done":
                                close_alert(c, f"task:{key}")
                        elif session.request.mode not in ("watch", "sync"):
                            close_alert(c, f"task:{key}")
                            first = report["sections"] or report["facts"]
                            alert(
                                c,
                                f"task:{key}",
                                title + " · 研究已完成",
                                first[0]["text"][:180] if first else "请查看报告。",
                                "info",
                                job["id"],
                            )
                reconcile(c)
        except InterruptedError:
            # Leave claimed work for recovery on the next launch.
            if not self.stop.is_set():
                raise
        except Cancelled:
            with self.db.txn(write=True) as c:
                c.execute(
                    "UPDATE runs SET state='cancelled',finished=? WHERE id=?", (now(), job["id"])
                )
                reconcile(c)
        except Exception as exc:
            msg = str(exc) if isinstance(exc, Problem) else "执行失败，请核对数据或重试。"
            log.error("Research job failed (%s)", type(exc).__name__)
            with self.db.txn(write=True) as c:
                c.execute(
                    """UPDATE runs SET state=CASE WHEN state='cancelling' THEN 'cancelled'
                              ELSE 'failed' END,error=?,finished=? WHERE id=?""",
                    (msg, now(), job["id"]),
                )
                if job["task_id"]:
                    alert(
                        c, f"failure:{job['task_id']}", "监控任务未能完成", msg, "high", job["id"]
                    )
        return True
