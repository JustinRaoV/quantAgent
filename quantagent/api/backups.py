"""Offline book download and a two-step transfer for a fresh installation only."""

from __future__ import annotations

import hashlib
import tempfile
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from .. import backup
from ..db import Problem, dump, now, save_setting, setting, today
from .queries import dashboard
from .responses import output
from .services import Services


def routes(services: Services) -> APIRouter:
    router = APIRouter(prefix="/api/backup")
    db = services.db

    @router.get("")
    def download():
        temporary = tempfile.TemporaryDirectory(prefix="quantagent-backup-")
        path = Path(temporary.name) / "backup.sqlite3"
        try:
            revision = db.backup(path)
            with db.txn(write=True) as c:
                save_setting(c, "last_backup", now())
                save_setting(c, "last_backup_revision", revision)
            return FileResponse(
                path,
                filename="quantagent-" + str(today()) + ".sqlite3",
                media_type="application/octet-stream",
                background=BackgroundTask(temporary.cleanup),
            )
        except Exception:
            temporary.cleanup()
            raise

    @router.get("/status")
    def status():
        with db.txn() as c:
            last = setting(c, "last_backup_revision")
            return output(
                {
                    "empty": backup.vacant(c),
                    "limit": backup.MAX_WEB_SIZE,
                    "changes": None
                    if last is None
                    else c.execute("SELECT count(*) FROM log WHERE id>?", (last,)).fetchone()[0],
                }
            )

    def check(c):
        # Reject a malformed record before it can break the landing page on the next launch.
        dump(dashboard(c, services.worker))

    async def read(request: Request, *, commit: bool):
        if services.preview:
            raise Problem("开发预览不支持恢复个人账本。")
        digest = hashlib.sha256()
        size = 0
        with tempfile.TemporaryDirectory(prefix="quantagent-check-") as temp:
            path = Path(temp) / "incoming.sqlite3"
            with path.open("xb") as file:
                async for chunk in request.stream():
                    size += len(chunk)
                    if size > backup.MAX_WEB_SIZE:
                        raise Problem("备份超过网页迁移上限，可使用终端恢复到新目录。")
                    digest.update(chunk)
                    file.write(chunk)
            if not size or size != int(request.headers["content-length"]):
                raise Problem("未收到完整的备份文件。")
            revision = digest.hexdigest()
            if commit and request.headers.get("x-confirm-backup") != revision:
                raise Problem("请先预览并确认同一份备份。")
            report = await run_in_threadpool(backup.transfer, db, path, commit=commit, check=check)
            return output({**report, "revision": revision, "restored": commit})

    @router.post("/inspect")
    async def inspect(request: Request):
        return await read(request, commit=False)

    @router.post("/restore")
    async def restore(request: Request):
        return await read(request, commit=True)

    return router
