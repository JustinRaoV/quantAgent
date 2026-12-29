"""Schema-constrained, local inference. No model credentials or Internet calls."""

from __future__ import annotations

import json
import os
import platform
import subprocess
import tempfile
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

import httpx

from .db import Problem, dump

CACHE = Path(os.environ.get("QUANTAGENT_MODEL_DIR", Path.home() / ".cache/quantagent")).expanduser()
BUILD = "b13598"
WEIGHTS = "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"
NAME = "Qwen3-4B-Instruct-2507"


class ModelFailure(RuntimeError):
    pass


class LocalModel:
    def __init__(self, *, enabled=True):
        self.dir = None
        self.process = None
        self.client = None
        self.lock = threading.Lock()
        self.external = os.getenv("QUANTAGENT_LOCAL_URL", "").rstrip("/")
        self.executable = CACHE / f"llama-{BUILD}" / "llama-server"
        self.weights = CACHE / WEIGHTS
        self.name = os.getenv("QUANTAGENT_LOCAL_MODEL", "") if self.external else NAME
        if self.external:
            u = urlsplit(self.external)
            if (
                u.scheme != "http"
                or u.hostname not in ("127.0.0.1", "::1")
                or u.username
                or u.password
                or u.query
                or u.fragment
                or u.path not in ("", "/v1")
                or not self.name
            ):
                raise Problem("模型仅允许本机 HTTP 地址和明确的模型名")
        self.enabled = enabled and os.getenv("QUANTAGENT_NO_MODEL") != "1"

    @property
    def available(self):
        return bool(
            self.enabled
            and (
                self.external
                or (
                    platform.system() == "Darwin"
                    and platform.machine() == "arm64"
                    and self.executable.is_file()
                    and self.weights.is_file()
                )
            )
        )

    def close(self):
        if self.client:
            self.client.close()
            self.client = None
        if self.process and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=8)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
        self.process = None
        if self.dir:
            self.dir.cleanup()
            self.dir = None

    def _start(self):
        if self.external:
            base = self.external.removesuffix("/v1")
            self.client = httpx.Client(base_url=base, trust_env=False, timeout=60)
            return
        self.dir = tempfile.TemporaryDirectory(prefix="quantagent-", dir="/tmp")
        sock = self.dir.name + "/model.sock"
        env = {k: os.environ[k] for k in ("HOME", "TMPDIR", "PATH", "LANG") if k in os.environ}
        self.process = subprocess.Popen(
            [
                self.executable,
                "-m",
                self.weights,
                "--host",
                sock,
                "--no-ui",
                "--no-agent",
                "--no-slots",
                "--parallel",
                "1",
                "-c",
                "12288",
                "--sleep-idle-seconds",
                "180",
                "--alias",
                NAME,
                "--reasoning",
                "off",
                "--reasoning-format",
                "none",
                "--log-disable",
            ],
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        self.client = httpx.Client(
            transport=httpx.HTTPTransport(uds=sock),
            base_url="http://localhost",
            timeout=70,
            trust_env=False,
        )
        deadline = time.monotonic() + 60
        while self.process.poll() is None and time.monotonic() < deadline:
            try:
                if self.client.get("/health", timeout=2).is_success:
                    return
            except httpx.HTTPError:
                pass
            time.sleep(0.25)
        self.close()
        raise ModelFailure("本机推理进程未就绪")

    def ask(self, system: str, data: dict, schema: dict, *, tokens=350):
        if not self.available:
            raise ModelFailure("未启用本机模型")
        with self.lock:
            try:
                if self.process and self.process.poll() is not None:
                    self.close()
                if not self.client:
                    self._start()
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
