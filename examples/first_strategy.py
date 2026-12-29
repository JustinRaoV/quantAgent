"""Offline example: customize the percentages, simulate, then open the JSON in QuantAgent."""

import argparse
import os
from pathlib import Path
from tempfile import TemporaryDirectory

from quantagent.backtest import simulate
from quantagent.history import History
from quantagent.parameters import StudyFile, read
from quantagent.studies import Allocation, Part, Study
from scripts.sample_market import create

# These are research inputs, never brokerage positions. 511010 tracks Chinese government bonds.
WEIGHTS = {"513100.SH": 25, "518880.SH": 25, "511010.SH": 25, "512890.SH": 25}


def build(history: History) -> Study:
    quotes = [history.get(code)[1] for code in [*WEIGHTS, "510300.SH"]]
    end = min(entry["end"] for entry in quotes)
    # Exclude the first observation. The opening orders require an earlier close.
    start = max(history.get(item["symbol"])[0].bars[1].day for item in quotes)
    rule = Part(
        name="四资产再平衡",
        mode="rebalance",
        frequency="monthly",
        weight=100,
        targets=[Allocation(symbol=s, weight=w) for s, w in WEIGHTS.items()],
    )
    return Study(
        name="四资产月度示例",
        capital=100000,
        start=start,
        end=end,
        benchmark="510300.SH",
        parts=[rule],
    )


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(
        description="生成可在工作台导入的策略参数。默认使用临时合成行情。"
    )
    parser.add_argument("--output", type=Path, help="新的 .json 文件，不覆盖已有文件")
    parser.add_argument("--data", type=Path, help="使用指定数据目录内已校验的 history/ 行情")
    args = parser.parse_args()
    if args.output and args.output.suffix.lower() != ".json":
        parser.error("输出文件须以 .json 结尾")
    with TemporaryDirectory() as tmp:
        history = History(args.data) if args.data else create(Path(tmp))
        study = build(history)
        content = StudyFile(study=study).model_dump_json(indent=2)
        result = simulate(read(content).study, history)
        print("本地 ETF 历史模拟" if args.data else "离线合成行情 · 仅验证程序，不代表投资表现")
        print(result["start"], "至", result["end"], "共", result["sessions"], "期")
        print("初始资金", study.capital, "期末模拟资产", result["stats"]["ending"])
        if args.output:
            with args.output.open("x", encoding="utf-8") as f:
                f.write(content + "\n")
            print("已写入参数", args.output)


if __name__ == "__main__":
    main()
