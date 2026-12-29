"""Optional schema-constrained inference on an explicitly configured loopback service."""

from __future__ import annotations

import json
import os
import threading
from urllib.parse import urlsplit

import httpx

from .db import Problem, dump


class ModelFailure(RuntimeError):
    pass


class LocalModel:
    def __init__(self, *, enabled=True):
        self.client: httpx.Client | None = None
        self.lock = threading.Lock()
        self.name = os.getenv("QUANTAGENT_LOCAL_MODEL", "").strip()
        self.endpoint = ""
        if not enabled or os.getenv("QUANTAGENT_NO_MODEL") == "1":
            return
        url = os.getenv("QUANTAGENT_LOCAL_URL", "").strip()
        if not url:
            return
        try:
            u = urlsplit(url)
            if (
                u.scheme != "http"
                or u.hostname not in ("127.0.0.1", "::1")
                or u.username is not None
                or u.password is not None
                or u.query
                or u.fragment
                or u.path not in ("", "/", "/v1", "/v1/")
                or not self.name
            ):
                raise ValueError
            host = "[::1]" if u.hostname == "::1" else "127.0.0.1"
            self.endpoint = f"http://{host}:{u.port or 80}"
        except ValueError:
            raise Problem("模型仅允许本机 HTTP 地址和明确的模型名") from None

    @property
    def available(self):
        return bool(self.endpoint)

    def close(self):
        if self.client:
            self.client.close()
            self.client = None

    def ask(self, system: str, data: dict, schema: dict, *, tokens=350):
        if not self.available:
            raise ModelFailure("未启用本机模型")
        with self.lock:
            try:
                if not self.client:
                    self.client = httpx.Client(
                        base_url=self.endpoint, trust_env=False, timeout=60, follow_redirects=False
                    )
                r = self.client.post(
                    "/v1/chat/completions",
                    json={
                        "model": self.name,
                        "temperature": 0,
                        "max_tokens": tokens,
                        "messages": [
                            {"role": "system", "content": system},
                            {"role": "user", "content": dump(data)},
                        ],
                        "response_format": {
                            "type": "json_schema",
                            "json_schema": {"name": "response", "strict": True, "schema": schema},
                        },
                    },
                )
                r.raise_for_status()
                choice = r.json()["choices"][0]
                if choice.get("finish_reason") == "length":
                    raise ModelFailure("本机模型输出不完整")
                answer = json.loads(choice["message"]["content"])
                if not isinstance(answer, dict):
                    raise ModelFailure("本机模型未返回对象")
                return answer
            except (OSError, httpx.HTTPError, KeyError, TypeError, IndexError, ValueError) as exc:
                if isinstance(exc, (OSError, httpx.TransportError)):
                    self.close()
                raise ModelFailure("本机模型不可用或输出校验失败") from exc


def structure(**fields):
    return {
        "type": "object",
        "properties": fields,
        "required": list(fields),
        "additionalProperties": False,
    }
