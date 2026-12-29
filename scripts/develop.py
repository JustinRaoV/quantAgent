"""Run an isolated copy of the application with an optional, synthetic market."""

from __future__ import annotations

import argparse
import os
import signal
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]


def no_remote_market(event, args):
    # In the synthetic market even a manual refresh must not splice in real prices.
    # This hook lives only in the disposable server process, not the installed app.
    if event in {"socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise PermissionError("合成行情模式不访问外部数据源")


def stop(_signum, _frame):
    # Uvicorn propagates the original signal after shutting down. Unwind the
    # temporary directory on termination from the native window as well.
    raise SystemExit(0)


def run(sample: bool, no_open: bool, print_url: bool):
    with TemporaryDirectory(prefix="quantagent-dev-") as temp:
        root = Path(temp)
        book = root / "book"
        site = root / "site"
        book.mkdir(mode=0o700)
        os.environ.update(
            QUANTAGENT_HOME=str(book),
            QUANTAGENT_MODEL_DIR=str(root / "models"),
            QUANTAGENT_NO_MODEL="1",
            QUANTAGENT_LOCAL_URL="",
            QUANTAGENT_LOCAL_MODEL="",
        )
        # Load the application only after selecting the new private directories.
        from quantagent.__main__ import serve
        from quantagent.db import Database, save_setting

        subprocess.run(
            ["npm", "run", "build", "--", "--outDir", str(site), "--emptyOutDir"],
            cwd=ROOT / "web",
            stdout=sys.stderr,
            check=True,
        )
        if sample:
            from scripts.sample_market import create

            create(book)
            sys.addaudithook(no_remote_market)
        with Database(book).txn(write=True) as c:
            save_setting(c, "practice", True)
        label = "合成行情" if sample else "空白账本"
        print(f"开发预览 · {label} · 仅用于测试，退出时清空", flush=True)
        serve(book, 0, no_open, print_url, web=site, preview="sample" if sample else "empty")


def main():
    os.umask(0o077)
    p = argparse.ArgumentParser(prog="./dev", description="临时开发环境，不加载个人账本或模型。")
    p.add_argument("--sample", action="store_true", help="使用离线合成行情")
    window = p.add_mutually_exclusive_group()
    window.add_argument("--mac", action="store_true", help="构建并运行隔离的原生 Mac 窗口")
    window.add_argument("--no-open", action="store_true", help="仅启动服务")
    window.add_argument("--print-url", action="store_true", help="在终端显示私人启动链接")
    args = p.parse_args()
    if args.mac:
        os.environ["QA_DEVELOP_MARKET"] = "sample" if args.sample else "empty"
        os.execl(str(ROOT / "macos/build"), "macos/build", "--preview")
    signal.signal(signal.SIGTERM, stop)
    run(args.sample, args.no_open, args.print_url)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except subprocess.CalledProcessError as exc:
        raise SystemExit(exc.returncode) from None
