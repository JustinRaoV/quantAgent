"""Exercise a downloaded wheel from an empty directory, independent of the checkout."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import time
import urllib.request
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlsplit


def exercise(base: str, ticket: str):
    http = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def request(path: str, data=None, *, token: str = ""):
        body = None if data is None else json.dumps(data).encode()
        headers = {"Content-Type": "application/json"} if data is not None else {}
        if token:
            headers["Authorization"] = "Bearer " + token
        req = urllib.request.Request(base + path, body, headers)
        with http.open(req, timeout=15) as response:
            return response.read()

    assert b"QuantAgent" in request("/")
    assert json.loads(request("/assets/manifest.webmanifest"))["start_url"] == "/"
    login = {"kind": "ticket", "value": ticket}
    token = json.loads(request("/api/session/login", login))["access"]
    for path, data in (("/api/session/login", login), ("/api/state", None)):
        try:
            request(path, data)
        except HTTPError as exc:
            if exc.code != 401:
                raise
        else:
            raise RuntimeError("Authenticated boundary failed.")

    state = json.loads(request("/api/state", token=token))
    assert not state["portfolio"]["accounts"]
    sample = json.loads(request("/api/lab/allocation/cadence", token=token))
    assert sample["synthetic"] is True and len(sample["rows"]) == 3
    assert all(len(row["curve"]) == 522 for row in sample["rows"])
    request("/api/accounts", {"name": "试用账户", "balance": "123.01"}, token=token)
    state = json.loads(request("/api/state", token=token))
    assert state["portfolio"]["value"] == "123.01"
    assert state["portfolio"]["accounts"][0]["name"] == "试用账户"
    assert request("/api/backup", token=token).startswith(b"SQLite format 3")
    print("Verified installed workbench", state["status"]["version"])


def check(wheel: Path, root: Path):
    venv, home = root / "runtime", root / "空白账本 book"
    windows = os.name == "nt"
    binary = venv / ("Scripts" if windows else "bin")
    python = binary / ("python.exe" if windows else "python")
    cli = binary / ("quantagent.exe" if windows else "quantagent")
    env = dict(
        os.environ,
        QUANTAGENT_HOME=str(home),
        QUANTAGENT_NO_MODEL="1",
        QUANTAGENT_LOCAL_URL="",
        QUANTAGENT_CONTAINER="",
        PYTHONUTF8="0",
    )
    env.pop("PYTHONPATH", None)
    env.pop("VIRTUAL_ENV", None)
    subprocess.run(["uv", "venv", "--python", "3.12", venv], env=env, cwd=root, check=True)
    subprocess.run(
        ["uv", "pip", "install", "--python", python, "--only-binary", ":all:", wheel],
        env=env,
        cwd=root,
        check=True,
    )
    with subprocess.Popen(
        [python, "-I", "-X", "utf8=0", "-m", "quantagent", "--port", "0", "--no-open"],
        env=env,
        cwd=root,
        stdout=subprocess.DEVNULL,
    ) as worker:
        try:
            limit = time.monotonic() + 60
            while not (home / ".access.json").is_file():
                if worker.poll() is not None or time.monotonic() > limit:
                    raise RuntimeError("Independent service failed to start.")
                time.sleep(0.1)
            output = subprocess.check_output([cli, "link"], env=env, cwd=root, timeout=40)
            url = urlsplit(output.split()[-1].decode("ascii"))
            assert url.hostname == "127.0.0.1"
            exercise(f"http://127.0.0.1:{url.port}", parse_qs(url.fragment)["ticket"][0])
        finally:
            worker.terminate()
            try:
                worker.wait(timeout=15)
            except subprocess.TimeoutExpired:
                worker.kill()


if __name__ == "__main__":
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument("wheel", type=Path)
    with TemporaryDirectory() as temp:
        check(args.parse_args().wheel.resolve(strict=True), Path(temp))
