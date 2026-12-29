"""The HTTP composition root. Business modules never import this package."""

from contextlib import asynccontextmanager, nullcontext
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from ..db import Database, Problem
from ..worker import Worker
from . import (
    accounts,
    allocation,
    backups,
    equities,
    markets,
    plans,
    research,
    strategies,
    workspace,
)
from .access import protect
from .resources import WEB as WEB
from .responses import install_errors, output, problem
from .services import Preview, Services


def create_app(
    db: Database,
    token: str,
    *,
    port=8765,
    worker: Worker | None = None,
    start_worker=True,
    web: Path = WEB,
    publish=None,
    preview: Preview | None = None,
    container: bool = False,
):
    if not token or len(token) < 24:
        raise Problem("访问密钥长度不足")
    services = Services(db, worker, preview, container)

    @asynccontextmanager
    async def lifespan(_):
        with services.running(start_worker=start_worker), publish() if publish else nullcontext():
            yield

    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.state.services = services
    protect(app, token=token, port=port, signin=services.signin)
    install_errors(app)
    for module in (
        workspace,
        backups,
        markets,
        strategies,
        allocation,
        equities,
        plans,
        accounts,
        research,
    ):
        app.include_router(module.routes(services))

    @app.get("/healthz")
    def health():
        return output({"ok": True, "container": container})

    @app.get("/")
    def frontend():
        if not (web / "index.html").is_file():
            return problem("网页资源缺失，请重新安装或从源码构建网页", 503)
        return FileResponse(web / "index.html")

    if (web / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=web / "assets"), name="assets")
    return app
