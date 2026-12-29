"""Same-origin boundary for a private workbench."""

from __future__ import annotations

import secrets
from typing import Literal

from fastapi import FastAPI, Request
from pydantic import BaseModel, ConfigDict, SecretStr

from ..backup import MAX_WEB_SIZE
from ..session import SignIn
from .responses import output, problem


class Login(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["ticket", "password"]
    value: SecretStr


class Password(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current: SecretStr = SecretStr("")
    value: SecretStr


def protect(app: FastAPI, *, token: str, port: int, signin: SignIn):
    @app.post("/api/session/password")
    def password(body: Password):
        if signin.preview:
            return problem("预览不能设置个人口令。", 403)
        signin.configure(body.value.get_secret_value(), body.current.get_secret_value())
        return output({"configured": True})

    @app.post("/api/session/link")
    def new_link():
        if signin.preview:
            return problem("预览不支持独立登录。", 403)
        return output({"ticket": signin.issue()})

    @app.post("/api/session/login")
    def login(body: Login):
        if not signin.accept(body.value.get_secret_value(), ticket=body.kind == "ticket"):
            return problem("登录链接已失效或口令不正确。", 401)
        return output({"access": token})

    @app.middleware("http")
    async def local_boundary(request: Request, call_next):
        host = request.headers.get("host", "")
        origin = request.headers.get("origin")
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            return problem("服务仅供本机使用", 403)
        if (origin and origin != f"http://{host}") or request.headers.get(
            "sec-fetch-site"
        ) == "cross-site":
            return problem("跨站访问已拒绝", 403)
        path = request.scope["path"]
        if path.startswith("/api"):
            supplied = request.headers.get("authorization", "").encode()
            login_request = path == "/api/session/login" and request.method == "POST"
            if not login_request and not secrets.compare_digest(
                supplied, f"Bearer {token}".encode()
            ):
                return problem("请使用一次性链接或个人口令解锁工作台", 401)
            if signin.preview and path.startswith(
                ("/api/clients/", "/api/statement", "/api/import", "/api/backup/")
            ):
                return problem("请勿在开发预览中连接个人账户或导入真实账单", 403)
            if request.method not in ("GET", "HEAD"):
                upload = path in {"/api/backup/inspect", "/api/backup/restore"}
                mime = "application/octet-stream" if upload else "application/json"
                if request.headers.get("content-type", "").split(";")[0] != mime:
                    return problem("请提交 SQLite 备份" if upload else "请提交 JSON 请求", 415)
                size = request.headers.get("content-length", "")
                limit = (
                    2048
                    if path.startswith("/api/session/")
                    else (MAX_WEB_SIZE if upload else 5_000_000)
                )
                if not size.isdecimal() or len(size) > 10 or int(size) > limit:
                    return problem("请求体过大或缺少长度", 413)
        response = await call_next(request)
        response.headers.update(
            {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "X-Frame-Options": "DENY",
                "Referrer-Policy": "no-referrer",
                "Cross-Origin-Resource-Policy": "same-origin",
                "Cross-Origin-Opener-Policy": "same-origin",
                "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
                "Content-Security-Policy": "default-src 'self'; connect-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'",
            }
        )
        return response
