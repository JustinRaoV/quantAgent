"""Single-owner HTTP launcher for the browser and the Docker image."""

from __future__ import annotations

import contextlib
import json
import os
import secrets
import socket
import webbrowser
from pathlib import Path

import httpx
import uvicorn

from .api import WEB, create_app
from .db import Database, Problem, dump, setting
from .platform_io import lock_exclusive, private_directory


def request_link(folder: Path) -> str:
    """Only a local CLI process can use the private file to request an expiring link."""
    file = folder / ".access.json"
    if not file.is_file() or file.is_symlink() or not private_directory(folder):
        raise Problem("工作台尚未运行，请先启动服务。")
    try:
        info = json.loads(file.read_bytes())
        port = int(info["port"])
        base = f"http://127.0.0.1:{port}"
        result = httpx.post(
            f"{base}/api/session/link",
            headers={"Authorization": "Bearer " + info["token"]},
            json={},
            trust_env=False,
            follow_redirects=False,
            timeout=5,
        )
        ticket = result.raise_for_status().json()["ticket"]
    except (httpx.HTTPError, OSError, ValueError, KeyError, TypeError):
        raise Problem("无法连接该目录的工作台，请检查服务是否已启动。") from None
    return f"{base}/#ticket={ticket}"


def login_link(folder: Path):
    open_window(request_link(folder), print_url=True)


def open_window(url: str, *, print_url=False):
    if print_url:
        print("一次性登录链接（5 分钟内有效，请勿分享）", url, sep="\n", flush=True)
    elif not webbrowser.open(url, new=2):
        print(
            "未能打开默认浏览器。请在另一终端运行 quantagent link 获取一次性登录链接。",
            flush=True,
        )


def serve(folder, port, no_open, print_url, *, web=None, preview=None):
    container = os.environ.get("QUANTAGENT_CONTAINER") == "1" and preview is None
    if container:
        no_open = True
    host = "0.0.0.0" if container else "127.0.0.1"
    if not 0 <= port <= 65535:
        raise Problem("端口号应介于 0 和 65535 之间。")

    site = web if web is not None else WEB
    if not (site / "index.html").is_file():
        raise Problem("前端尚未构建，请使用 ./start")
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    if not private_directory(folder):
        raise Problem("数据目录需仅允许当前用户访问，请使用单独的私有目录。")
    access = folder / ".access.json"
    with (folder / ".lock").open("ab") as lock:
        try:
            lock_exclusive(lock)
        except BlockingIOError:
            if access.is_file():
                info = json.loads(access.read_text(encoding="utf-8"))
                if not no_open or print_url:
                    open_window(request_link(folder), print_url=print_url)
                print(f"工作台已经运行在本机 {info['port']} 端口。")
                return
            raise Problem("工作台正在启动，请稍后再试。") from None
        # We own the lock. A hard shutdown could leave the previous launch file behind.
        access.unlink(missing_ok=True)
        db = Database(folder)
        with db.txn() as c:
            if bool(setting(c, "practice", False)) != (preview is not None):
                raise Problem("模拟账本不能作为个人账本使用。")
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            sock.bind((host, port))
            sock.listen(128)
            selected = sock.getsockname()[1]
            info = {"port": selected, "token": secrets.token_urlsafe(32)}

            @contextlib.contextmanager
            def publish():
                temp = folder / ".access.tmp"
                temp.unlink(missing_ok=True)
                with open(
                    temp, "x", encoding="utf-8", opener=lambda p, flags: os.open(p, flags, 0o600)
                ) as f:
                    f.write(dump(info))
                os.replace(temp, access)
                # Clean up inside ASGI lifespan, before the server re-raises SIGTERM.
                try:
                    print(f"QuantAgent · 个人工作台 · 127.0.0.1:{selected}", flush=True)
                    if container:
                        print(
                            "登录工作台请运行 docker compose exec -T app quantagent link",
                            flush=True,
                        )
                    if not container and (not no_open or print_url):
                        ticket = app.state.services.signin.issue()
                        url = f"http://127.0.0.1:{selected}/#ticket={ticket}"
                        open_window(url, print_url=print_url)
                    yield
                finally:
                    access.unlink(missing_ok=True)

            app = create_app(
                db,
                info["token"],
                port=selected,
                publish=publish,
                web=site,
                preview=preview,
                container=container,
            )
            config = uvicorn.Config(
                app,
                host=host,
                port=selected,
                access_log=False,
                log_level="warning",
                proxy_headers=False,
                server_header=False,
                ws="none",
            )
            server = uvicorn.Server(config)
            server.run(sockets=[sock])
