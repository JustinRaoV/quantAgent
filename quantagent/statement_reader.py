"""Parse an untrusted copy or a locally selected screenshot into a review-only draft."""

from __future__ import annotations

import base64
import csv
import json
import re
import subprocess
import unicodedata
from datetime import datetime
from pathlib import Path

from pydantic import Field, model_validator

from .connections import vision_available
from .db import TZ, Problem, today
from .strategy import GOLD, StrategyId, statement_scope, strategies
from .types import Model


class Input(Model):
    strategy_id: StrategyId = "main"
    account: int = Field(gt=0, le=2**53)
    text: str | None = Field(None, min_length=1, max_length=150_000)
    image: str | None = Field(None, min_length=1, max_length=4_800_000)

    @model_validator(mode="after")
    def exactly_one(self):
        if bool(self.image) == bool(self.text):
            raise ValueError("请选择一张持仓截图或粘贴持仓表")
        return self


def recognize(encoded):
    if not vision_available():
        raise Problem("截图识别需要 macOS 和 Swift，可改用粘贴持仓表")
    try:
        data = base64.b64decode(encoded, validate=True)
        if not data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")):
            raise ValueError
        result = subprocess.run(
            ["/usr/bin/swift", str(Path(__file__).with_name("vision.swift"))],
            input=data,
            capture_output=True,
            check=True,
            timeout=55,
        )
        boxes = sorted(json.loads(result.stdout), key=lambda v: v[1])
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        raise Problem(
            "无法在本机读取图片，请裁剪为清晰的 PNG 或 JPEG 持仓截图，或粘贴数据"
        ) from exc
    lines = []
    for item in boxes:
        if not lines or item[1] - lines[-1][0][1] > 0.55 * min(item[2], lines[-1][0][2]):
            lines.append([])
        lines[-1].append(item)
    return "\n".join("\t".join(i[3] for i in sorted(row)) for row in lines)


COLUMNS = {
    "symbol": ("证券代码", "股票代码", "基金代码", "代码"),
    "quantity": (
        "持仓数量",
        "股票余额",
        "证券数量",
        "持仓",
        "股份余额",
        "持有份额",
        "股票数量",
        "证券余额",
        "总数量",
    ),
    "available": (
        "可用余额",
        "可用数量",
        "可卖数量",
        "可卖",
        "可用",
        "可卖份额",
        "可用股份",
        "可用股数",
    ),
    "price": ("市价", "当前价", "现价", "最新价", "收盘价"),
    "cost": ("成本价", "成本单价", "参考成本价"),
}
ALIASES = {k: key for key, synonyms in COLUMNS.items() for k in synonyms}
CASH = {
    "cash": ("资金余额", "现金余额", "现金总额"),
    "available_cash": ("可用资金", "可用现金", "资金可用", "可用金额"),
}
BANK = {
    "quantity": (
        "持有克重",
        "持有克数",
        "持有黄金",
        "黄金余额",
        "总克重",
        "持有总克重",
        "持仓克数",
        "持有份额",
        "持有重量",
    ),
    "available": (
        "可赎回克重",
        "可赎回克数",
        "可用克数",
        "可卖克重",
        "可卖出克数",
        "可赎回",
        "可用克重",
    ),
    "price": ("赎回价", "实时赎回价", "我卖出", "客户卖出价", "银行买入价"),
    "ask": ("申购价", "实时申购价", "我买入", "客户买入价", "银行卖出价"),
    "cost": ("买入均价", "成本均价", "持仓均价", "平均成本价"),
}
UNIT = r"(?:\s*\(?(?:元/克|元|克|g|股|份)\)?)?"
NUMBER = r"(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,14})(?:\.[0-9]{1,8})?"


def numeric(value):
    found = re.fullmatch(r"\s*[¥￥]?\s*(" + NUMBER + ")" + UNIT + r"\s*", value)
    return found[1].replace(",", "") if found else None


def labeled(raw, mapping):
    out = {}
    for key, labels in mapping.items():
        pattern = (
            r"(?:^|[\s|])(?:"
            + "|".join(labels)
            + ")"
            + UNIT
            + r"[ \t:]*\n?[ \t]*[¥￥]?("
            + NUMBER
            + ")"
            + UNIT
            + r"(?=$|[\s|])"
        )
        values = {s.replace(",", "") for s in re.findall(pattern, raw)}
        if len(values) == 1:
            out[key] = values.pop()
    return out


def cells(line):
    if "\t" in line:
        return [v.strip() for v in line.split("\t")]
    if "," in line and not re.search(r"\s{2}", line):
        try:
            return [v.strip() for v in next(csv.reader([line], strict=True))]
        except csv.Error as exc:
            raise Problem("无法解析持仓表中的分隔符或引号") from exc
    return line.split()


def parse(c, account, raw, source="paste", strategy_id="main"):
    channels, routes = statement_scope(strategies(c), strategy_id)
    channel = next((x for x in channels if x.account == account), None)
    if not channel:
        raise Problem("请选择已纳入的账户")
    raw = (
        unicodedata.normalize("NFKC", raw.lstrip("\ufeff"))
        .replace("\r\n", "\n")
        .replace("\r", "\n")
    )
    if re.search("密码|验证码|动态口令|支付口令|登录密钥", raw):
        raise Problem("请只选择持仓区域，勿提供登录信息")
    mapped = [r.symbol for r in routes if r.account == account]
    balances = {} if channel.provider == "cib" else labeled(raw, CASH)
    positions, warnings, duplicates = {}, [], set()
    if raw.startswith("QuantAgent-XtQuant"):
        parts = raw.partition("\n")[0].split("\t")
        owner = c.execute("SELECT name,currency FROM accounts WHERE id=?", (account,)).fetchone()
        if (
            len(parts) != 3
            or parts[0] != "QuantAgent-XtQuant"
            or parts[2] != "账户 " + unicodedata.normalize("NFKC", owner["name"])
            or owner["currency"] != "CNY"
            or channel.provider == "cib"
            or source != "paste"
        ):
            raise Problem("MiniQMT 核对表与当前人民币证券账户别名不符，请检查来源")
        try:
            captured = datetime.fromisoformat(parts[1])
        except ValueError as exc:
            raise Problem("MiniQMT 核对表日期格式不正确") from exc
        if not captured.tzinfo or captured.astimezone(TZ).date() != today():
            raise Problem("请重新读取今日 MiniQMT 持仓，不能把旧表当成今日数据")
        source = "xtquant"
        warnings.append(
            f"MiniQMT 文件标注北京时间 {captured.astimezone(TZ):%H:%M} 读取。请核对终端交易日、资金和持仓，另填独立报价。"
        )
    if channel.provider == "cib":
        if any(
            other in raw
            for other in ("民生银行", "工商银行", "浦发银行", "建设银行", "招商银行", "平安银行")
        ):
            raise Problem("检测到其他银行，请切换到兴业银行的黄金持仓")
        if "兴业" not in raw:
            warnings.append("未识别出合作银行，请在京东金融确认是兴业银行的持仓。")
        if GOLD in mapped and (fields := labeled(raw, BANK)):
            positions[GOLD] = fields
        warnings.append("仅识别明确标注买卖方向的金价。请按自己卖出可得和买入需付的顺序核对。")
    else:
        header = None
        for line in raw.splitlines():
            data = cells(line.strip())
            names = [ALIASES.get(re.sub(r"\((?:元|股|份)\)$", "", v)) for v in data]
            if "symbol" in names and "quantity" in names:
                header = names if all(names.count(k) <= 1 for k in COLUMNS) else None
                continue
            if not header or len(data) != len(header):
                continue
            token = data[header.index("symbol")].upper().removeprefix("'")
            if re.fullmatch(r'="[0-9]{6}"', token):
                token = token[2:-1]
            candidates = [s for s in mapped if s == token or s.split(".")[0] == token]
            if len(candidates) != 1:
                continue
            symbol = candidates[0]
            if symbol in positions or symbol in duplicates:
                positions.pop(symbol, None)
                duplicates.add(symbol)
                warnings.append(f"{symbol} 有多行记录，请手动核对总数。")
                continue
            fields = {
                k: number
                for k, v in zip(header, data, strict=True)
                if k and k != "symbol" and (number := numeric(v)) is not None
            }
            if "quantity" in fields:
                positions[symbol] = fields
        # A single holding detail page with named values and a matching code.
        if not positions and not duplicates and not header:
            found = [
                s
                for s in mapped
                if re.search(
                    r"(?<![A-Z0-9])" + re.escape(s.split(".")[0]) + r"(?![A-Z0-9.])", raw.upper()
                )
            ]
            if len(found) == 1:
                fields = labeled(raw, {k: v for k, v in COLUMNS.items() if k != "symbol"})
                if "quantity" in fields:
                    positions[found[0]] = fields
        if len(mapped) > len(positions):
            warnings.append("部分代码未匹配，请补全空白字段。不会把缺失持仓视为零。")
    if not positions and not balances:
        raise Problem("未能匹配已绑定的持仓或资金。请检查代码、表头，或直接手填。")
    return {"source": source, **balances, "positions": positions, "warnings": warnings}
