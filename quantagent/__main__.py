"""Launch the local workbench or maintain the private ledger."""

from __future__ import annotations

import argparse
import contextlib
import os
import shutil
import sqlite3
import sys
import tempfile
from pathlib import Path

from .db import DB_FILE, Database, Problem, dump, home
from .ledger import validate
from .server import login_link, serve
from .session import set_password


def restore(source: Path, folder: Path):
    streamed = source == Path("-")
    if folder.exists() or (not streamed and not source.is_file()):
        raise Problem("只支持从有效备份恢复到尚不存在的新目录")
    folder.parent.mkdir(exist_ok=True, parents=True, mode=0o700)
    with tempfile.TemporaryDirectory(prefix=".restore-", dir=folder.parent) as temp:
        if streamed:
            if sys.stdin.isatty():
                raise Problem("请从文件重定向备份或使用备份文件路径。")
            source = Path(temp) / "input.sqlite3"
            with source.open("xb") as destination:
                shutil.copyfileobj(sys.stdin.buffer, destination)
        new = Path(temp) / DB_FILE
        with contextlib.closing(
            sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True)
        ) as backup:
            if (
                backup.execute("PRAGMA application_id").fetchone()[0] != 1363234354
                or backup.execute("PRAGMA integrity_check").fetchone()[0] != "ok"
            ):
                raise Problem("备份类型或内容不正确")
            with contextlib.closing(sqlite3.connect(new)) as target:
                backup.backup(target)
        db = Database(Path(temp))
        with db.txn() as c:
            if c.execute("PRAGMA foreign_key_check").fetchone():
                raise Problem("备份关联完整性检查失败")
            validate(c)
        folder.mkdir(mode=0o700)
        os.replace(new, folder / DB_FILE)


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="QuantAgent · 个人投资工作台")
    parser.add_argument("--no-open", action="store_true")
    parser.add_argument("--print-url", action="store_true", help="在当前终端显示私人启动链接")
    parser.add_argument("--port", type=int, default=os.environ.get("QUANTAGENT_PORT", "8765"))
    commands = parser.add_subparsers(dest="command")
    commands.add_parser("link", help="在本机终端显示一次性登录链接")
    commands.add_parser("password", help="设置或重置可选的浏览器登录口令")
    for k in ("backup", "restore"):
        cmd = commands.add_parser(k)
        cmd.add_argument(
            "file",
            type=Path,
            help="备份路径" + ("，或用 - 从标准输入读取" if k == "restore" else ""),
        )
        if k == "restore":
            cmd.add_argument("--to", type=Path, required=True)
    commands.add_parser("verify")
    commands.add_parser("verify-market", help="离线复算全市场日线指标并核对缓存完整性")
    commands.add_parser("verify-equity", help="离线核对历史股票池、逐日总回报与滚动股息率")
    audit = commands.add_parser("verify-fundamentals", help="离线核对财报版本与股本生效日期")
    audit.add_argument("--replay", action="store_true", help="截断五个历史时点重跑并逐股复核取值")
    research = commands.add_parser(
        "study-factors", help="离线检验 60 项因子、七组组合和逐年样本外区间"
    )
    research.add_argument(
        "--pool", choices=("all", "main", "both"), default="both", help="全市场、沪深主板或两组"
    )
    research.add_argument(
        "--compare-controls", action="store_true", help="仅重建两股票池、五种处理的因子复核"
    )
    commands.add_parser("study-allocation", help="按冻结规则重放 10 万元资产配置方案")
    commands.add_parser("verify-allocation", help="逐日核对配置研究、截断回放及联合区间")
    cycles = commands.add_parser("study-cycles", help="离线重算长周期资产配置与中美债对照")
    cycles.add_argument("--download", action="store_true", help="首次下载并封存此次研究公开资料")
    commands.add_parser("verify-cycles", help="从本机资料完整重算并核验长周期研究")
    commands.add_parser("verify-factors", help="检查研究版本，截断历史重算训练和持仓结果")
    financial = commands.add_parser("sync-fundamentals", help="补充历史财报与股本，不读取账本")
    financial.add_argument(
        "--all-periods", action="store_true", help="重新核对所有报告期的后续版本"
    )
    args = parser.parse_args()
    folder = home()
    if args.command == "link":
        login_link(folder)
    elif args.command == "password":
        from getpass import getpass

        if not sys.stdin.isatty():
            raise Problem("请在交互式终端中设置口令，以免口令出现在日志或命令记录里。")
        password = getpass("设置个人口令（12 至 128 个字符） ")
        if password != getpass("再次输入个人口令 "):
            raise Problem("两次输入的口令不同。")
        set_password(folder, password)
        print("已保存口令。浏览器中可用它解锁工作台，现有窗口继续有效。")
    elif args.command == "restore":
        restore(args.file, args.to)
        print("已恢复并核验", args.to)
    elif args.command == "verify-market":
        from .universe import Universe

        print(dump(Universe(folder).verify()))
    elif args.command == "verify-equity":
        from .equity.integrity import inspect_panel
        from .equity.service import pinned

        print(dump(inspect_panel(pinned(folder))))
    elif args.command in ("study-cycles", "verify-cycles"):
        from .allocation.cycles.study import run

        print(
            dump(
                run(
                    folder,
                    download=getattr(args, "download", False),
                    verify=args.command == "verify-cycles",
                )
            )
        )
    elif args.command in ("study-allocation", "verify-allocation"):
        from .equity.service import Library
        from .equity.trials import AllocationRequest, Trials

        research = Trials(Library(folder))
        tape = research.library.market()
        if args.command == "verify-allocation":
            from .allocation.audit import verify

            print(dump(verify(research, tape)))
        else:
            report = research.compute(
                AllocationRequest(fingerprint=tape.fingerprint),
                lambda label, n: print(f"{n:3}%  {label}", flush=True),
            )
            print(
                dump(
                    dict(
                        id=report["id"],
                        studies=len(report["rows"]),
                        contrasts=report["tests"]["contrasts"],
                        passed=report["tests"]["passed"],
                    )
                )
            )
    elif args.command in ("study-factors", "verify-factors"):
        from .equity.service import Library
        from .equity.trials import MAIN, Design, Request, Trials

        research = Trials(Library(folder))
        tape = research.library.market()
        if args.command == "verify-factors":
            from .equity.audit_trials import verify

            print(dump(verify(research, tape)))
        elif args.compare_controls:
            result = research.compute(
                Request(design=MAIN, fingerprint=tape.fingerprint, compare_controls=True),
                lambda label, n: print(f"{n:3}%  {label}", flush=True),
            )
            print(dump(dict(settings=len(result["rows"]), fields=len(result["joint"]))))
        else:
            for key, config in (("all", Design()), ("main", MAIN)):
                if args.pool not in (key, "both"):
                    continue
                result = research.compute(
                    Request(design=config, fingerprint=tape.fingerprint),
                    lambda label, n: print(f"{n:3}%  {label}", flush=True),
                )
                print(
                    dump(
                        dict(
                            pool=key,
                            id=result["id"],
                            train=result["fit"]["through"],
                            selection=result["fit"]["fields"],
                            attempts=len(result["portfolios"]["holdout"]),
                        )
                    )
                )
    elif args.command in ("verify-fundamentals", "sync-fundamentals"):
        from .equity import financial_store
        from .equity.service import pinned

        def progress(phase=None, percent=0):
            if phase:
                print(f"{percent:3}%  {phase}", flush=True)

        if args.command == "sync-fundamentals":
            from .screen_sync import message

            try:
                financial_store.refresh(
                    folder, pinned(folder), progress, all_periods=args.all_periods
                )
            except Exception as exc:
                raise Problem(message(exc)) from None
        tape = pinned(folder)
        checks = financial_store.verify(folder, tape)
        if args.command == "verify-fundamentals" and args.replay:
            from .equity.verification import check_financial_replay

            checks["replay"] = check_financial_replay(tape)
        print(dump(checks))
    elif args.command:
        if not (folder / DB_FILE).is_file():
            raise Problem("未找到需要备份或验证的账本")
        db = Database(folder)
        if args.command == "backup":
            db.backup(args.file)
            print("已备份", args.file)
        elif args.command == "verify":
            with db.txn() as c:
                validate(c)
                if c.execute("PRAGMA foreign_key_check").fetchone():
                    raise Problem("账本关联完整性检查失败")
            print("账本完整性与流水重放检查通过。")
    else:
        serve(
            folder,
            args.port,
            args.no_open,
            args.print_url,
        )


def entrypoint():
    # Redirected output on Windows may use a legacy code page without Chinese.
    # Leave terminal encoding and non-file streams (e.g. test capture) alone.
    for stream in (sys.stdout, sys.stderr):
        if stream is not None and not stream.isatty() and hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    try:
        main()
    except (Problem, OSError, sqlite3.Error) as e:
        print(f"QuantAgent · {e}", file=sys.stderr)
        raise SystemExit(1) from None
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    entrypoint()
