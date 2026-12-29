"""Decimal-safe responses and user-facing validation errors."""

from __future__ import annotations

import sqlite3

from fastapi import FastAPI, Response
from fastapi.exceptions import RequestValidationError

from ..db import Problem, dump
from ..imports import FIELDS


def output(data, status=200):
    # Financial Decimal fields are stringified once, never rounded by JSON encoders.
    return Response(content=dump(data), status_code=status, media_type="application/json")


def problem(detail, status=422):
    return output({"error": detail}, status)


def install_errors(app: FastAPI):
    @app.exception_handler(Problem)
    async def invalid(_, exc):
        return problem(str(exc))

    @app.exception_handler(sqlite3.IntegrityError)
    async def conflict(_, exc):
        return problem("记录已存在或关联对象不正确，请核对账户、代码及流水号。", 409)

    @app.exception_handler(sqlite3.OperationalError)
    async def busy(_, exc):
        return problem("无法读写本地账本，请检查磁盘空间或稍后重试。", 503)

    @app.exception_handler(RequestValidationError)
    async def schema_error(_, exc):
        error = exc.errors()[0]
        label = str(error["loc"][-1])
        msg = error["msg"].removeprefix("Value error, ")
        if not any(ord(ch) > 127 for ch in msg):
            msg = (
                FIELDS.get(
                    label,
                    {
                        "review": "复核日期",
                        "url": "资料链接",
                        "threshold": "监控价格",
                        "deadline": "目标日期",
                        "question": "研究问题",
                        "balance": "初始现金",
                        "content": "记录内容",
                    }.get(label, "输入"),
                )
                + "格式不正确，请检查必填项、日期和精度。"
            )
        return problem(msg)
